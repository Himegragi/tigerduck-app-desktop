import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { gunzip } from "node:zlib";
import type { ScoreCourse, ScoreSemester } from "../../shared/score-history";

interface TranscriptCourse extends Omit<ScoreCourse, "credits"> {
  index?: string;
  term: string;
  credits?: number;
}

interface TranscriptSemester extends Omit<ScoreSemester, "courses"> {
  courses: TranscriptCourse[];
}

interface ScoreParserExports extends WebAssembly.Exports {
  memory: WebAssembly.Memory;
  score_alloc(size: number): number;
  score_free(pointer: number): void;
  score_semesters(input: number, size: number, resultSize: number): number;
}

const decompress = promisify(gunzip);
let scoreModule: Promise<WebAssembly.Module> | undefined;

async function loadScoreModule(): Promise<WebAssembly.Module> {
  const asset = await readFile(join(__dirname, "score-grades.wasm.gz"));
  return WebAssembly.compile(await decompress(asset));
}

export async function readTranscriptSemesters(html: string): Promise<TranscriptSemester[]> {
  const loading = scoreModule ??= loadScoreModule();
  try {
    const [module, { WASI }] = await Promise.all([loading, import("node:wasi")]);
    // Each read gets its own linear memory. The reactor needs no host directories or environment.
    const wasi = new WASI({ version: "preview1" });
    const instance = await WebAssembly.instantiate(module, wasi.getImportObject() as WebAssembly.Imports);
    wasi.initialize(instance);
    const parser = instance.exports as ScoreParserExports;
    if (!(parser.memory instanceof WebAssembly.Memory) || typeof parser.score_alloc !== "function" ||
        typeof parser.score_free !== "function" || typeof parser.score_semesters !== "function") {
      throw new Error("Invalid SwiftSoup score parser exports");
    }
    return readSemesters(parser, html);
  } catch (error) {
    // Reopen the asset on the next read, including after a reactor returns no result.
    if (scoreModule === loading) scoreModule = undefined;
    throw error;
  }
}

function readSemesters(parser: ScoreParserExports, html: string): TranscriptSemester[] {
  const htmlBytes = Buffer.from(html, "utf8");
  const lengthSize = Uint32Array.BYTES_PER_ELEMENT;
  const resultLength = parser.score_alloc(lengthSize + htmlBytes.length);
  const input = resultLength + lengthSize;
  let output = 0;
  try {
    new Uint8Array(parser.memory.buffer, input, htmlBytes.length).set(htmlBytes);
    output = parser.score_semesters(input, htmlBytes.length, resultLength);
    if (!output) throw new Error("Unable to read SwiftSoup score rows");
    const length = new DataView(parser.memory.buffer).getUint32(resultLength, true);
    const json = Buffer.from(parser.memory.buffer, output, length).toString("utf8");
    // A syntactically valid credit can overflow Double. JSON carries that value as a string.
    return JSON.parse(json, (key, value: unknown) =>
      key === "credits" && value === "Infinity" ? Infinity : value) as TranscriptSemester[];
  } finally {
    if (output) parser.score_free(output);
    parser.score_free(resultLength);
  }
}
