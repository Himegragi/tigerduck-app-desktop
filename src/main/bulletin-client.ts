import type { BulletinDetail, BulletinPage, BulletinSummary, BulletinTaxonomy, BulletinTaxonomyOption } from "../shared/bulletins";

const productionOrigin = "https://api.tigerduck.app";

export interface FetchedBulletinDetail extends Omit<BulletinDetail, "hasSource"> {
  sourceUrl: string;
}

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Invalid bulletin response");
  }
  return value as Record<string, unknown>;
}

export function isBulletinId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function parseSummary(value: unknown): BulletinSummary {
  const { id, title, title_clean, canonical_org, content_tags = [], posted_at, summary } = record(value);
  if (!isBulletinId(id) || typeof title !== "string" ||
      (title_clean !== null && typeof title_clean !== "string") ||
      (canonical_org !== null && typeof canonical_org !== "string") ||
      !Array.isArray(content_tags) || !content_tags.every((tag) => typeof tag === "string") ||
      (summary !== null && typeof summary !== "string") ||
      (posted_at !== null && (typeof posted_at !== "string" || !Number.isFinite(Date.parse(posted_at))))) {
    throw new Error("Invalid bulletin summary");
  }
  return {
    id,
    title: title_clean?.trim() || title,
    canonicalOrg: canonical_org,
    contentTags: content_tags,
    postedAt: posted_at,
    summary,
  };
}

function parseTaxonomyOptions(value: unknown): BulletinTaxonomyOption[] {
  if (!Array.isArray(value)) throw new Error("Invalid bulletin taxonomy options");
  return value.map((option: unknown) => {
    const { id, label } = record(option);
    if (typeof id !== "string" || typeof label !== "string") {
      throw new Error("Invalid bulletin taxonomy option");
    }
    return { id, label };
  });
}

export class BulletinClient {
  constructor(private readonly origin = productionOrigin) {}

  async list(cursor: number | null): Promise<BulletinPage> {
    const query = new URLSearchParams({ limit: "30" });
    if (cursor !== null) query.set("cursor", String(cursor));
    const { items, next_cursor } = record(await this.get(`/v4/bulletins?${query}`));
    if (!Array.isArray(items) || (next_cursor !== null && !isBulletinId(next_cursor))) {
      throw new Error("Invalid bulletin page");
    }
    return { items: items.map(parseSummary), nextCursor: next_cursor === cursor ? null : next_cursor };
  }

  async detail(id: number): Promise<FetchedBulletinDetail> {
    const value = record(await this.get(`/v4/bulletins/${id}`));
    const summary = parseSummary(value);
    const { body_clean, body_md, raw_publisher, source_url } = value;
    if (summary.id !== id ||
        (body_clean !== null && typeof body_clean !== "string") ||
        (body_md !== null && typeof body_md !== "string") ||
        (raw_publisher !== null && typeof raw_publisher !== "string") || typeof source_url !== "string") {
      throw new Error("Invalid bulletin detail");
    }
    return {
      ...summary,
      body: body_clean?.trim() || body_md?.trim() || summary.summary?.trim() || null,
      rawPublisher: raw_publisher,
      sourceUrl: source_url,
    };
  }

  async taxonomy(): Promise<BulletinTaxonomy> {
    const { orgs, tags } = record(await this.get("/v4/bulletins/taxonomy"));
    return { orgs: parseTaxonomyOptions(orgs), tags: parseTaxonomyOptions(tags) };
  }

  private async get(path: string): Promise<unknown> {
    const response = await fetch(new URL(path, this.origin), {
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`Bulletin API returned HTTP ${response.status}`);
    return response.json();
  }
}
