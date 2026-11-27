import { rm } from "node:fs/promises";
import { join } from "node:path";
import { mergeBulletinPages, type BulletinPage, type BulletinSummary, type BulletinTaxonomy } from "../shared/bulletins";
import { isBulletinId, type FetchedBulletinDetail } from "./bulletin-client";
import { LocalCache } from "./local-cache";

function isNullableString(value: unknown): boolean {
  return value === null || typeof value === "string";
}

type CachedSummary = Omit<BulletinSummary, "contentTags"> & { contentTags?: string[] };
type CachedPage = Omit<BulletinPage, "items"> & { items: CachedSummary[] };
type CachedDetail = Omit<FetchedBulletinDetail, "contentTags"> & CachedSummary;

function withContentTags<T extends CachedSummary>(bulletin: T): T & { contentTags: string[] } {
  return { ...bulletin, contentTags: bulletin.contentTags ?? [] };
}

function isCachedSummary(value: unknown): value is CachedSummary {
  if (typeof value !== "object" || value === null) return false;
  const { id, title, canonicalOrg, contentTags, postedAt, summary } = value as Record<string, unknown>;
  return isBulletinId(id) && typeof title === "string" && isNullableString(canonicalOrg) &&
    (contentTags === undefined || (Array.isArray(contentTags) && contentTags.every((tag) => typeof tag === "string"))) &&
    isNullableString(summary) &&
    (postedAt === null || (typeof postedAt === "string" && Number.isFinite(Date.parse(postedAt))));
}

function isCachedPage(value: unknown): value is CachedPage {
  if (typeof value !== "object" || value === null) return false;
  const { items, nextCursor } = value as Record<string, unknown>;
  return Array.isArray(items) && items.every(isCachedSummary) &&
    (nextCursor === null || isBulletinId(nextCursor));
}

function isCachedDetail(value: unknown, id: number): value is CachedDetail {
  if (!isCachedSummary(value) || value.id !== id) return false;
  return "body" in value && isNullableString(value.body) &&
    "rawPublisher" in value && isNullableString(value.rawPublisher) &&
    "sourceUrl" in value && typeof value.sourceUrl === "string";
}

function isCachedTaxonomy(value: unknown): value is BulletinTaxonomy {
  function validOptions(options: unknown): boolean {
    return Array.isArray(options) && options.every((option: unknown) =>
      typeof option === "object" && option !== null &&
      "id" in option && typeof option.id === "string" &&
      "label" in option && typeof option.label === "string");
  }
  return typeof value === "object" && value !== null &&
    "orgs" in value && validOptions(value.orgs) && "tags" in value && validOptions(value.tags);
}

export class BulletinCache {
  private readonly list: LocalCache<CachedPage>;
  private readonly taxonomy: LocalCache<BulletinTaxonomy>;
  private readonly details = new Map<number, LocalCache<CachedDetail>>();

  constructor(private readonly directory: string) {
    this.list = new LocalCache(join(directory, "list.json"), isCachedPage);
    this.taxonomy = new LocalCache(join(directory, "taxonomy.json"), isCachedTaxonomy);
  }

  /** Mac's BulletinFeed.forgetPreviousEndpointBulletins: forgets the list, the bulletins and the taxonomy. */
  async clear() {
    this.details.clear();
    await Promise.all([this.list.clear(), this.taxonomy.clear(), rm(join(this.directory, "details"), { recursive: true, force: true })])
      .catch(() => console.warn("Unable to clear the bulletin cache"));
  }

  async readList() {
    const snapshot = await this.list.read().catch(() => undefined);
    return snapshot && {
      ...snapshot,
      data: { ...snapshot.data, items: snapshot.data.items.map(withContentTags) },
    };
  }

  async readTaxonomy() {
    const snapshot = await this.taxonomy.read().catch(() => undefined);
    return snapshot?.data;
  }

  async recordTaxonomy(taxonomy: BulletinTaxonomy) {
    await this.taxonomy.write(taxonomy).catch(() => console.warn("Unable to save the bulletin taxonomy cache"));
  }

  async recordPage(cursor: number | null, result: BulletinPage, lastUpdatedAt: string) {
    await this.list.update((previous) => {
      if (cursor === null) return mergeBulletinPages(undefined, result);
      // A refreshed list may have moved to a different cursor while this request was in flight.
      if (previous?.nextCursor === cursor) {
        return mergeBulletinPages({ ...previous, items: previous.items.map(withContentTags) }, result);
      }
    }, lastUpdatedAt).catch(() => console.warn("Unable to save the bulletin list cache"));
  }

  async readDetail(id: number) {
    const snapshot = await this.detailCache(id).read().catch(() => undefined);
    return snapshot && withContentTags(snapshot.data);
  }

  async recordDetail(detail: FetchedBulletinDetail) {
    await this.detailCache(detail.id).write(detail)
      .catch(() => console.warn("Unable to save the bulletin detail cache"));
  }

  private detailCache(id: number): LocalCache<CachedDetail> {
    let cache = this.details.get(id);
    if (!cache) {
      cache = new LocalCache(join(this.directory, "details", `${id}.json`),
        (value): value is CachedDetail => isCachedDetail(value, id));
      this.details.set(id, cache);
    }
    return cache;
  }
}
