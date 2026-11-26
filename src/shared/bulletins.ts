export interface BulletinSummary {
  id: number;
  title: string;
  canonicalOrg: string | null;
  postedAt: string | null;
  summary: string | null;
}

export interface BulletinDetail extends BulletinSummary {
  body: string | null;
  rawPublisher: string | null;
}

export interface BulletinPage {
  items: BulletinSummary[];
  nextCursor: number | null;
}
