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
  pinned: boolean;
  unread: boolean;
  replies: number;
}
