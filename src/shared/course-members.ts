export interface CourseMember {
  id: number;
  name: string;
  studentId: string;
  isMe: boolean;
  role: { shortName: string; name: string; sortOrder: number };
}
