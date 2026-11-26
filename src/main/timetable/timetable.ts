import type { Timetable } from "../../shared/timetable";
import type { SchoolLogin } from "../school/school-login";
import { CourseQuery, readEnrollment } from "./course-selection";

export class SchoolTimetable {
  private readonly query: CourseQuery;

  constructor(
    private readonly school: SchoolLogin,
    schoolOrigin: string | undefined,
    private readonly language: "zh" | "en",
  ) {
    this.query = new CourseQuery(schoolOrigin);
  }

  async refresh(): Promise<Timetable> {
    const session = this.school.getSession();
    if (!session) throw new Error("School sign-in required");
    const courseNumbers = await readEnrollment(session.courseSelection);
    const semester = await this.query.openSemester();
    if (!semester) throw new Error("Missing school selection semester");
    const courses = await Promise.all(courseNumbers.map((courseNo) =>
      this.query.lookup(semester, courseNo, this.language)));
    if (session !== this.school.getSession()) throw new Error("School session changed");
    return { semester, courses };
  }
}
