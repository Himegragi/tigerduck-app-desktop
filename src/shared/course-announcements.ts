import type { MoodleFile } from "./course-materials";

export interface CourseAnnouncement {
  attachments?: MoodleFile[];
  id: number;
  title: string;
  parts?: { text: string; url?: string }[];
  body: string;
  author: string;
  created: number | null;
  unread: number;
}

export interface AnnouncementSummary {
  count: number;
  unread: number;
}
