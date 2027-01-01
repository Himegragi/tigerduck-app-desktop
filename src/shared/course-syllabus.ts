export interface CourseSyllabus {
  grading: string;
  outline: string;
  content: string;
  references: string;
  notes: string;
  objectives: string;
  website?: string;
  methods: number[];
  other: string;
}

export function syllabusWebsite(value: unknown) {
  if (typeof value !== "string" || !URL.canParse(value)) return undefined;
  const url = new URL(value);
  return ["https:", "http:"].includes(url.protocol) ? url.href : undefined;
}
