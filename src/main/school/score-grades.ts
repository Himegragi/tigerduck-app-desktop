import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { gunzip } from "node:zlib";

interface ScoreGradeRow {
  sourceOffset?: number;
  firstRow: boolean;
  details: [index: string, term: string, code: string, name: string, credits: string, remark: string];
  grade: string;
  passed: boolean;
}

interface ScoreParserExports extends WebAssembly.Exports {
  memory: WebAssembly.Memory;
  score_alloc(size: number): number;
  score_free(pointer: number): void;
  score_rows(input: number, size: number, resultSize: number): number;
}

const decompress = promisify(gunzip);
let scoreModule: Promise<WebAssembly.Module> | undefined;

async function loadScoreModule(): Promise<WebAssembly.Module> {
  const asset = await readFile(join(__dirname, "score-grades.wasm.gz"));
  return WebAssembly.compile(await decompress(asset));
}

export async function readScoreGradeRows(html: string): Promise<ScoreGradeRow[]> {
  scoreModule ??= loadScoreModule().catch((error) => {
    scoreModule = undefined;
    throw error;
  });
  const [module, { WASI }] = await Promise.all([scoreModule, import("node:wasi")]);
  // Each read gets its own linear memory. The reactor needs no host directories or environment.
  const wasi = new WASI({ version: "preview1" });
  const instance = await WebAssembly.instantiate(module, wasi.getImportObject() as WebAssembly.Imports);
  wasi.initialize(instance);
  const parser = instance.exports as ScoreParserExports;
  const htmlBytes = Buffer.from(html, "utf8");
  const lengthSize = Uint32Array.BYTES_PER_ELEMENT;
  const resultLength = parser.score_alloc(lengthSize + htmlBytes.length);
  const input = resultLength + lengthSize;
  let output = 0;
  try {
    new Uint8Array(parser.memory.buffer, input, htmlBytes.length).set(htmlBytes);
    output = parser.score_rows(input, htmlBytes.length, resultLength);
    if (!output) throw new Error("Unable to read SwiftSoup score rows");
    const length = new DataView(parser.memory.buffer).getUint32(resultLength, true);
    const json = Buffer.from(parser.memory.buffer, output, length).toString("utf8");
    return JSON.parse(json) as ScoreGradeRow[];
  } finally {
    if (output) parser.score_free(output);
    parser.score_free(resultLength);
  }
}
