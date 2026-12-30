import type { MoodleFile } from "./course-materials";

export interface CourseAnnouncement {
  attachments?: MoodleFile[];
  id: number;
  title: string;
  parts?: { text: string; url?: string }[];
  body: string;
  author: string;
  created: number | null;
  replies?: number;
  unread: number;
}

export interface AnnouncementSummary {
  count: number;
  unread: number;
}

export function announcementSummary(rows: CourseAnnouncement[]): AnnouncementSummary {
  return { count: rows.length, unread: rows.reduce((total, row) => total + row.unread, 0) };
}

/** A partial list can account for the viewed posts, but cannot clear unread posts outside it. */
export function summaryAfterView(overview: AnnouncementSummary | null | undefined,
  loaded: AnnouncementSummary, marked: number): AnnouncementSummary {
  if (!overview || loaded.count >= overview.count) return loaded;
  return { count: overview.count, unread: Math.max(loaded.unread, overview.unread - marked) };
}
