export interface CourseMember {
  id: number;
  name: string;
  studentId: string;
  isMe: boolean;
  role: { shortName: string; name: string; sortOrder: number };
}

export interface MemberProfile {
  groups: string[];
  courses: string[];
  picture?: string;
  email: string;
}
