import { randomUUID } from "node:crypto";
import type { ImportedTimetable } from "../../shared/timetable";
import { decodeTimetableShare } from "../../shared/timetable-share";
import { accountCacheKey } from "../account-cache-key";
import type { LocalCache } from "../local-cache";
import type { SchoolLogin } from "../school/school-login";
import { CourseQuery, isRecord } from "./course-selection";
import { isCourse } from "./timetable-cache";

interface SavedImports {
  owner: string;
  people: ImportedTimetable[];
}

export function isSavedImports(value: unknown): value is SavedImports {
  return isRecord(value) && typeof value.owner === "string" && Array.isArray(value.people) &&
    value.people.every(person => isRecord(person) && typeof person.id === "string" &&
      typeof person.nickname === "string" && typeof person.studentId === "string" &&
      Array.isArray(person.terms) && person.terms.length > 0 && person.terms.every(term =>
        isRecord(term) && typeof term.semester === "string" && Array.isArray(term.courses) && term.courses.every(isCourse)));
}

export class ImportedTimetables {
  private readonly query: CourseQuery;

  constructor(private readonly school: SchoolLogin, schoolOrigin: string | undefined,
    private readonly cache: LocalCache<SavedImports>) {
    this.query = new CourseQuery(schoolOrigin);
  }

  async read() {
    const session = this.school.getSession();
    if (!session) return [];
    const saved = await this.cache.read();
    return this.school.getSession() === session && saved?.data.owner === accountCacheKey(session.studentId)
      ? saved.data.people : [];
  }

  async delete(id: string) {
    const session = this.school.getSession();
    if (!session) throw new Error("Sign in to delete a classmate");
    const owner = accountCacheKey(session.studentId);
    await this.cache.update(previous => {
      if (this.school.getSession() !== session || previous?.owner !== owner)
        throw new Error("School session changed");
      return { owner, people: previous.people.filter(person => person.id !== id) };
    });
    if (this.school.getSession() !== session) throw new Error("School session changed");
  }

  async rename(id: string, nickname: string) {
    const session = this.school.getSession();
    if (!session) throw new Error("Sign in to rename a classmate");
    const owner = accountCacheKey(session.studentId);
    await this.cache.update(previous => {
      if (this.school.getSession() !== session || previous?.owner !== owner ||
          !previous.people.some(person => person.id === id)) throw new Error("Unknown imported classmate");
      return { owner, people: previous.people.map(person => person.id === id ? { ...person, nickname } : person) };
    });
    if (this.school.getSession() !== session) throw new Error("School session changed");
    return nickname;
  }

  async save(code: string, nickname: string, language: "en" | "zh", replaceId?: string) {
    const session = this.school.getSession();
    const shared = decodeTimetableShare(code);
    if (!session || shared.studentId === session.studentId.toUpperCase()) throw new Error("Invalid import");
    const checkSession = () => {
      if (this.school.getSession() !== session) throw new Error("School session changed");
    };
    const owner = accountCacheKey(session.studentId);
    const person: ImportedTimetable = { id: randomUUID(), studentId: shared.studentId, nickname, terms: [] };
    for (const { semester, courseNos } of shared.terms) {
      const rows = await Promise.all(courseNos.map(no => this.query.findCourse(semester, no, language)));
      checkSession();
      person.terms.push({ semester, courses: rows.filter(course => course !== undefined) });
    }
    await this.cache.update(previous => {
      checkSession();
      const people = previous?.owner === owner ? previous.people : [];
      const existing = person.studentId ? people.find(entry => entry.studentId === person.studentId) : undefined;
      if (existing?.id !== replaceId) throw new Error("Imported timetable changed");
      if (!existing) return { owner, people: [...people, person] };
      person.id = existing.id;
      person.nickname = existing.nickname;
      return { owner, people: people.map(entry => entry.id === existing.id ? person : entry) };
    });
    checkSession();
    return person;
  }
}
