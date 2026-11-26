export interface BulletinSummary {
  id: number;
  title: string;
  canonicalOrg: string | null;
  postedAt: string | null;
}

export interface BulletinPage {
  items: BulletinSummary[];
  nextCursor: number | null;
}
