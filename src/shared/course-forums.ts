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
}

export interface ForumPost {
  id: number;
  parentId: number | null;
  subject: string;
  author: string;
  body: string;
}
