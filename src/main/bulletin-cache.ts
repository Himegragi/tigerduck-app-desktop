import { join } from "node:path";
import { mergeBulletinPages, type BulletinPage, type BulletinSummary } from "../shared/bulletins";
import { isBulletinId, type FetchedBulletinDetail } from "./bulletin-client";
import { LocalCache } from "./local-cache";

function isNullableString(value: unknown): boolean {
  return value === null || typeof value === "string";
}

function isCachedSummary(value: unknown): value is BulletinSummary {
  if (typeof value !== "object" || value === null) return false;
  const { id, title, canonicalOrg, postedAt, summary } = value as Record<string, unknown>;
  return isBulletinId(id) && typeof title === "string" && isNullableString(canonicalOrg) &&
    isNullableString(summary) &&
    (postedAt === null || (typeof postedAt === "string" && Number.isFinite(Date.parse(postedAt))));
}

function isCachedPage(value: unknown): value is BulletinPage {
  if (typeof value !== "object" || value === null) return false;
  const { items, nextCursor } = value as Record<string, unknown>;
  return Array.isArray(items) && items.every(isCachedSummary) &&
    (nextCursor === null || isBulletinId(nextCursor));
}

function isCachedDetail(value: unknown, id: number): value is FetchedBulletinDetail {
  if (!isCachedSummary(value) || value.id !== id) return false;
  return "body" in value && isNullableString(value.body) &&
    "rawPublisher" in value && isNullableString(value.rawPublisher) &&
    "sourceUrl" in value && typeof value.sourceUrl === "string";
}

export class BulletinCache {
  private readonly list: LocalCache<BulletinPage>;
  private readonly details = new Map<number, LocalCache<FetchedBulletinDetail>>();

  constructor(private readonly directory: string) {
    this.list = new LocalCache(join(directory, "list.json"), isCachedPage);
  }

  readList() {
    return this.list.read().catch(() => undefined);
  }

  async recordPage(cursor: number | null, result: BulletinPage, lastUpdatedAt: string) {
    await this.list.update((previous) => {
      if (cursor === null) return mergeBulletinPages(undefined, result);
      // A refreshed list may have moved to a different cursor while this request was in flight.
      if (previous?.nextCursor === cursor) return mergeBulletinPages(previous, result);
    }, lastUpdatedAt).catch(() => console.warn("Unable to save the bulletin list cache"));
  }

  async readDetail(id: number) {
    const snapshot = await this.detailCache(id).read().catch(() => undefined);
    return snapshot?.data;
  }

  async recordDetail(detail: FetchedBulletinDetail) {
    await this.detailCache(detail.id).write(detail)
      .catch(() => console.warn("Unable to save the bulletin detail cache"));
  }

  private detailCache(id: number): LocalCache<FetchedBulletinDetail> {
    let cache = this.details.get(id);
    if (!cache) {
      cache = new LocalCache(join(this.directory, "details", `${id}.json`),
        (value): value is FetchedBulletinDetail => isCachedDetail(value, id));
      this.details.set(id, cache);
    }
    return cache;
  }
}
