export interface CourseAnnouncement {
  id: number;
  title: string;
  body: string;
  author: string;
  created: number | null;
  unread: number;
}

export interface AnnouncementSummary {
  count: number;
  unread: number;
}
