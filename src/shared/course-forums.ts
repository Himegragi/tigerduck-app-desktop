import type { MoodleFile } from "./course-materials";

export interface CourseForum {
  id: number;
  name: string;
  intro: string;
  count: number;
  unread: boolean;
}

export interface ForumDiscussion {
  id: number;
  title: string;
  preview: string;
  author?: string;
  pinned: boolean;
  unread: boolean;
  replies: number;
  /** Last activity in the thread, absent from older saved lists. */
  modified?: number | null;
  /** The opening post's, shown while its thread is not there. Absent from a list saved before these. */
  parts?: ForumPost["parts"];
  created?: number | null;
  attachments?: MoodleFile[];
}

export interface ForumPost {
  id: number;
  parentId: number | null;
  subject: string;
  author: string;
  body: string;
  /** Absent, like the two below, from a thread saved before posts held them. */
  parts?: { text: string; url?: string }[];
  created?: number | null;
  attachments?: MoodleFile[];
}

/** Which saved thread lists an attachment. */
export interface ForumFileSource {
  forumId: number;
  discussionId: number;
}
