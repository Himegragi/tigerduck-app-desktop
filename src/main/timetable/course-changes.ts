import { createHash } from "node:crypto";
import type { CourseChange, CourseChanges } from "../../shared/course-changes";
import type { LocalCache } from "../local-cache";
import type { SchoolLogin, SchoolSession } from "../school/school-login";
import type { TigerSyncClient } from "../tigersync/client";
import { isRecord, isSemester } from "./course-selection";

function isOptionalText(value: unknown) {
  return value == null || typeof value === "string";
}

function isOptionalTextList(value: unknown) {
  return value == null || (Array.isArray(value) && value.every((entry) => typeof entry === "string"));
}

function isChange(value: unknown): value is CourseChange {
  return isRecord(value) && Number.isSafeInteger(value.id) &&
    typeof value.course_no === "string" && typeof value.kind === "string" &&
    isOptionalTextList(value.periods) && isOptionalTextList(value.class_days) &&
    [value.room, value.start, value.end, value.note_zh, value.note_en].every(isOptionalText);
}

function isFeed(value: unknown): value is CourseChanges {
  return isRecord(value) && isSemester(value.term) && Array.isArray(value.changes) && value.changes.every(isChange);
}

interface SavedCourseChanges {
  key: string;
  version: string;
  feed: CourseChanges;
}

export function isSavedCourseChanges(value: unknown): value is SavedCourseChanges {
  return isRecord(value) && typeof value.key === "string" && typeof value.version === "string" &&
    !!value.version && isFeed(value.feed);
}

interface CourseList {
  term: string;
  courses: string[];
}

interface Query extends CourseList {
  key: string;
  session: SchoolSession;
  isCurrent(): boolean;
}

export class CourseChangesFeed {
  private pending?: { query: Query; controller: AbortController; result: Promise<CourseChanges | undefined> };

  constructor(
    private readonly school: SchoolLogin,
    private readonly client: TigerSyncClient,
    private readonly cache: LocalCache<SavedCourseChanges>,
    private readonly backend: () => string,
    private readonly list: (session: SchoolSession, isCurrent: () => boolean) => Promise<CourseList | undefined>,
  ) {}

  private async current(): Promise<Query | undefined> {
    const session = this.school.getSession();
    if (!session) return;
    const root = this.backend();
    const isCurrent = () => this.school.getSession() === session && this.backend() === root;
    const list = await this.list(session, isCurrent);
    if (!isCurrent() || !list) return;
    const { term, courses } = list;
    const key = createHash("sha256").update(JSON.stringify([session.studentId, root, term, courses])).digest("hex");
    return { key, term, courses, session, isCurrent };
  }

  private async saved(query: Query) {
    const saved = (await this.cache.read().catch(() => undefined))?.data;
    if (query.isCurrent() && saved?.key === query.key && saved.feed.term === query.term) return saved;
  }

  async readCached() {
    const query = await this.current();
    if (!query?.isCurrent()) return;
    const saved = await this.saved(query);
    if (query.isCurrent()) return saved?.feed;
  }

  forget() {
    this.pending?.controller.abort();
    this.pending = undefined;
  }

  async refresh() {
    const query = await this.current();
    if (!query?.isCurrent()) return;
    let pending = this.pending;
    if (pending?.query.session !== query.session || pending.query.key !== query.key) {
      this.forget();
      const controller = new AbortController();
      pending = { query, controller, result: this.fetchFeed(query, controller.signal) };
      this.pending = pending;
    }
    try {
      const feed = await pending.result;
      if (query.isCurrent() && !pending.controller.signal.aborted) return feed;
    } finally {
      if (this.pending === pending) this.pending = undefined;
    }
  }

  private async fetchFeed(query: Query, signal: AbortSignal) {
    const { session, key, term, courses } = query;
    const isCurrent = () => !signal.aborted && query.isCurrent();
    const saved = await this.saved(query);
    if (!isCurrent()) return;
    const reply = await this.client.request({ studentId: session.studentId, isCurrent, signal }, "/calendar/course-changes", {
      method: "POST", body: () => ({ term, courses, kinds: ["assessment", "online"], version: saved?.version }),
    }).catch(() => undefined);
    // A roster edit can finish while the request is out, before a window asks for its new list.
    if (!isCurrent() || (await this.current())?.key !== key || !isCurrent()) return;
    if (!reply || reply.unchanged !== false || typeof reply.version !== "string" || !reply.version ||
        !isFeed(reply) || reply.term !== term) return saved?.feed;
    const feed = { term, changes: reply.changes };
    await this.cache.write({ key, version: reply.version, feed }).catch(() => {});
    if (isCurrent()) return feed;
  }
}
