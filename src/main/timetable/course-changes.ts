import { join } from "node:path";
import type { CourseChange, CourseChanges } from "../../shared/course-changes";
import type { BackendHttp } from "../backend-http";
import { LocalCache } from "../local-cache";
import { isRecord, isSemester } from "./course-selection";

interface SavedCourseChanges {
  feed: CourseChanges;
  etag: string | null;
}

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

function isSavedFeed(value: unknown): value is SavedCourseChanges {
  return isRecord(value) && (value.etag === null || typeof value.etag === "string") && isFeed(value.feed);
}

export class CourseChangesFeed {
  private readonly cache: LocalCache<SavedCourseChanges>;
  private pending?: Promise<CourseChanges | undefined>;
  /** Bumped when the backend changes, so an answer from the old backend is not kept. */
  private generation = 0;

  constructor(cacheDirectory: string, private readonly backend: BackendHttp) {
    this.cache = new LocalCache(join(cacheDirectory, "course-changes", "current.json"), isSavedFeed);
  }

  async readCached() {
    return (await this.cache.read().catch(() => undefined))?.data.feed;
  }

  async refresh() {
    if (this.pending) return this.pending;
    this.pending = this.fetchFeed();
    try {
      return await this.pending;
    } finally {
      this.pending = undefined;
    }
  }

  /** Mac's CourseChangeStore.endpointDidChange: the next refresh asks the new backend afresh. */
  async forget() {
    this.generation += 1;
    this.pending = undefined;
    await this.cache.clear().catch(() => {});
  }

  private async fetchFeed() {
    const generation = this.generation;
    const saved = (await this.cache.read().catch(() => undefined))?.data;
    try {
      const response = await this.backend.fetch("/v4/calendar/course-changes", {
        headers: saved?.etag ? { "If-None-Match": saved.etag } : undefined,
        redirect: "manual",
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) {
        await response.body?.cancel();
        return saved?.feed;
      }
      const feed: unknown = await response.json();
      if (!isFeed(feed)) return saved?.feed;
      if (generation !== this.generation) return undefined;
      await this.cache.write({ feed, etag: response.headers.get("etag") }).catch(() => {});
      return feed;
    } catch {
      return saved?.feed;
    }
  }
}
