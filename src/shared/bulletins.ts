export interface BulletinSummary {
  id: number;
  title: string;
  canonicalOrg: string | null;
  contentTags: string[];
  postedAt: string | null;
  summary: string | null;
}

export interface BulletinDetail extends BulletinSummary {
  body: string | null;
  rawPublisher: string | null;
  hasSource: boolean;
}

export interface BulletinPage {
  items: BulletinSummary[];
  nextCursor: number | null;
}

export interface CachedBulletinPage {
  data: BulletinPage;
  lastUpdatedAt: string;
}

export type BulletinListResult =
  | ({ ok: true } & CachedBulletinPage)
  | { ok: false; reason: "offline" | "failed" | "not-signed-in" | "decoding" }
  | { ok: false; reason: "http"; status: number; snippet: string };

export function mergeBulletinPages(previous: BulletinPage | undefined, next: BulletinPage): BulletinPage {
  const items = new Map(previous?.items.map((bulletin) => [bulletin.id, bulletin]));
  // If a cursor row disappeared, the server may return to a page we've already fetched.
  const nextCursor = next.nextCursor !== null && items.has(next.nextCursor) ? null : next.nextCursor;
  for (const bulletin of next.items) items.set(bulletin.id, bulletin);
  return { items: [...items.values()], nextCursor };
}

export interface BulletinTaxonomyOption {
  id: string;
  label: string;
}

export interface BulletinTaxonomy {
  orgs: BulletinTaxonomyOption[];
  tags: BulletinTaxonomyOption[];
}
