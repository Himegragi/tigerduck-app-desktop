import { join } from "node:path";
import { mergeBulletinPages, type BulletinPage, type BulletinSummary } from "../shared/bulletins";
import { isBulletinId } from "./bulletin-client";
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

export class BulletinCache {
  private readonly list: LocalCache<BulletinPage>;

  constructor(directory: string) {
    this.list = new LocalCache(join(directory, "list.json"), isCachedPage);
  }

  readList() {
    return this.list.read().catch(() => undefined);
  }

  async recordPage(cursor: number | null, result: BulletinPage) {
    await this.list.update((previous) => {
      if (cursor === null) return mergeBulletinPages(undefined, result);
      // A pagination response from before a restart of the feed must not overwrite its cursor.
      if (previous?.nextCursor === cursor) return mergeBulletinPages(previous, result);
    }).catch(() => console.warn("Unable to save the bulletin list cache"));
  }
}
