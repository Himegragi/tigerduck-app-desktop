import type { BulletinPage, BulletinSummary } from "../shared/bulletins";

const productionOrigin = "https://api.tigerduck.app";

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
  const { id, title, title_clean, canonical_org, posted_at } = record(value);
  if (!isBulletinId(id) || typeof title !== "string" ||
      (title_clean !== null && typeof title_clean !== "string") ||
      (canonical_org !== null && typeof canonical_org !== "string") ||
      (posted_at !== null && (typeof posted_at !== "string" || !Number.isFinite(Date.parse(posted_at))))) {
    throw new Error("Invalid bulletin summary");
  }
  return {
    id,
    title: title_clean?.trim() || title,
    canonicalOrg: canonical_org,
    postedAt: posted_at,
  };
}

export class BulletinClient {
  constructor(private readonly origin = productionOrigin) {}

  async list(): Promise<BulletinPage> {
    const { items, next_cursor } = record(await this.get("/v4/bulletins?limit=30"));
    if (!Array.isArray(items) || (next_cursor !== null && !isBulletinId(next_cursor))) {
      throw new Error("Invalid bulletin page");
    }
    return { items: items.map(parseSummary), nextCursor: next_cursor };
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
