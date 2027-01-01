export interface CourseMember {
  id: number;
  name: string;
  studentId: string;
  isMe: boolean;
  role: { shortName: string; name: string; sortOrder: number };
  /** Absent from a list saved before the list asked for them; empty when Moodle gave none. */
  email?: string;
  groups?: string[];
  /** Absent from a list saved before the list asked for these three. */
  description?: string;
  interests?: string[];
  fields?: { name: string; value: string }[];
}

export interface MemberProfile {
  groups: string[];
  courses: string[];
  picture?: string;
  email: string;
}
