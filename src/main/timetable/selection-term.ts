import { join } from "node:path";
import { LocalCache } from "../local-cache";
import type { TeachingTerms } from "../calendar/teaching-terms";
import { type CourseQuery, isSemester } from "./course-selection";

export class SelectionTerm {
  private readonly remembered: LocalCache<string>;

  constructor(
    cacheDirectory: string,
    private readonly query: CourseQuery,
    private readonly teachingTerms: TeachingTerms,
  ) {
    this.remembered = new LocalCache(join(cacheDirectory, "semester", "open-selection.json"), isSemester);
  }

  async resolve() {
    const open = await this.query.openSemester().catch(() => undefined);
    if (open) {
      await this.remembered.update((old) => old === open ? undefined : open).catch(() => {});
      return open;
    }
    const previous = await this.remembered.read().catch(() => undefined);
    if (previous) return previous.data;

    return this.teachingTerms.current();
  }
}
