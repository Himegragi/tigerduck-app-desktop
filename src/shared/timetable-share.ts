import { knownHeads as heads, prefix } from "./timetable-share-format";

// Wire format and canonical representations are defined in Apple ADR 0023.
export interface SharedTimetable {
  studentId: string;
  sharedAt?: Date;
  terms: { semester: string; courseNos: string[] }[];
}

type Failure = "unrelated" | "damaged" | "newer" | "pairing";
export class ShareCodeError extends Error {
  constructor(readonly reason: Failure) { super(reason); }
}

function check(condition: unknown): asserts condition {
  if (!condition) throw new ShareCodeError("damaged");
}

const digits = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const course = /^(3[A-Z]{2}|[A-Z]{2}|3[A-Z])([0-9A-Z]{6,7})$/;
const pad = (n: number, width: number) => String(n).padStart(width, "0");
const repeat = <T>(n: number, read: () => T) => Array.from({ length: n }, read);

function choose(n: number, k: number) {
  if (k > n) return 0n;
  let value = 1n;
  for (let i = 1; i <= k; i++) value = value * BigInt(n - i + 1) / BigInt(i);
  return value;
}

class Bits {
  pos = 0;
  constructor(readonly data: string) {}
  read(width: number, max = Infinity) {
    check(this.pos + width <= this.data.length);
    const n = parseInt(this.data.slice(this.pos, this.pos + width), 2);
    this.pos += width;
    check(n <= max);
    return n;
  }
  gamma(max = Infinity) {
    let width = 0;
    while (!this.read(1)) check(++width <= 32);
    const n = 2 ** width + (width ? this.read(width) : 0);
    check(n <= max);
    return n;
  }
  subset(n: number, empty: boolean) {
    let count = this.gamma(n + Number(empty)) - Number(empty);
    const limit = choose(n, count);
    let rank = 0n;
    for (let mask = 1n; mask < limit; mask <<= 1n) rank = rank * 2n + BigInt(this.read(1));
    check(rank < limit);
    const selected = [];
    for (let i = n - 1; count && i >= 0; i--) {
      const weight = choose(i, count);
      if (rank >= weight) {
        selected.unshift(i);
        rank -= weight;
        count--;
      }
    }
    return selected;
  }
  chars(length: number) {
    return repeat(length, () => digits[this.read(6, 35)]).join("");
  }
}

function checkedBits(payload: string) {
  check(/^[0-9A-Z]+$/.test(payload));
  let bits = "";
  for (let i = 0; i < payload.length; i += 6) {
    const group = payload.slice(i, i + 6);
    const width = group.length === 6 ? 31 : group.length * 5;
    const n = parseInt(group, 36);
    check(n < 2 ** width);
    bits += n.toString(2).padStart(width, "0");
  }
  const reader = new Bits(bits);
  const expected = reader.read(32);
  let crc = 0xffffffff;
  function update(byte: number) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  for (const ch of prefix) update(ch.charCodeAt(0));
  for (let i = 32; i < bits.length; i += 8) update(parseInt(bits.slice(i, i + 8).padEnd(8, "0"), 2));
  check((~crc >>> 0) === expected);
  return reader;
}

function readTerms(r: Bits, year: number) {
  const explicit = r.read(1);
  const count = r.gamma(24);
  if (explicit) {
    const terms = repeat(count, () => pad(r.read(10, 999), 3) + digits[r.read(6, 35)]);
    check(terms.every((term, i) => !i || terms[i - 1] > term));
    check(!terms.every(term => "12H".includes(term[3])) || Number(terms[0].slice(0, 3)) > year + 1);
    return terms;
  }
  const distance = r.gamma();
  const yearsAgo = distance === 1 ? 0 : distance === 2 ? -1 : distance - 2;
  let slot = (year - yearsAgo) * 3 + r.read(2, 2);
  return Array.from({ length: count }, (_, i) => {
    if (i) slot -= r.gamma();
    check(slot >= 0);
    return pad(Math.floor(slot / 3), 3) + "12H"[slot % 3];
  });
}

function readStudent(r: Bits, oldest: number) {
  if (r.read(1)) {
    const id = r.chars(r.gamma(16));
    check(!/^[A-Z]\d{8}$/.test(id) || Number(id.slice(1, 4)) > oldest);
    return id;
  }
  let index = 0;
  while (index < 3 && r.read(1)) index++;
  const letter = "BMD"[index] ?? String.fromCharCode(65 + r.read(5, 25));
  check(index < 3 || !"BMD".includes(letter));
  const year = oldest + 1 - r.gamma(oldest + 1);
  return letter + pad(year, 3) + pad(r.read(17, 99999), 5);
}

function readHeads(r: Bits) {
  const selected = r.subset(heads.length, true).map(i => heads[i]);
  const unknown = r.gamma(1379 - heads.length) - 1;
  let previous = -1;
  for (let i = 0; i < unknown; i++) {
    const n = r.read(11, 1377);
    check(n > previous);
    previous = n;
    const letter = (index: number) => String.fromCharCode(65 + index);
    const head = n >= 1352 ? "3" + letter(n - 1352) :
      (n >= 676 ? "3" : "") + letter(Math.floor(n % 676 / 26)) + letter(n % 26);
    check(!heads.includes(head));
    selected.push(head);
  }
  check(selected.length);
  return selected;
}

function level(r: Bits) {
  if (!r.read(1)) return 1 + r.read(2);
  if (!r.read(1)) return 5;
  const n = r.read(4, 9);
  check(n === 0 || n >= 6);
  return n;
}

function readCourses(r: Bits, head: string, count: number) {
  let lastLevel: number | undefined;
  let previous = "";
  const number = () => pad(r.read(10, 999), 3);
  const serial = () => pad(r.gamma(99), 2);
  return repeat(count, () => {
    let tail: string;
    if (!r.read(1)) {
      let n: number;
      if (lastLevel === undefined) n = level(r);
      else if (!r.read(1)) n = lastLevel;
      else {
        const explicit = r.read(1);
        n = explicit ? level(r) : lastLevel + 1;
        check(!explicit || (n !== lastLevel && n !== lastLevel + 1));
      }
      check(n <= 9);
      lastLevel = n;
      tail = n + number() + (r.read(1) ? "7" : "3") + serial();
    } else {
      const shape = r.read(2);
      if (shape === 0) tail = number() + (r.read(1) ? "B0" : "A0") + serial();
      else if (shape === 1) tail = "G" + number() + "3" + serial();
      else if (shape === 2) tail = number() + "7" + serial();
      else {
        const literal = r.read(1);
        tail = literal ? r.chars(6 + r.read(1)) : pad(r.read(24, 9999999), 7);
        check(!literal || !/^\d{7}$/.test(tail));
        check(!/^(?:\d{4}[37]|\d{3}[AB]0|G\d{3}3|\d{3}7)(?!00)\d{2}$/.test(tail));
      }
    }
    check(tail > previous && course.exec(head + tail)?.[1] === head);
    previous = tail;
    return head + tail;
  });
}

function packed(code: string): SharedTimetable {
  if (/^[2-9]/.test(code)) throw new ShareCodeError("newer");
  check(code.startsWith("1"));
  const r = checkedBits(code.slice(1));
  const sharedAt = new Date(Date.UTC(2023, 11, 31, 16) + r.read(24) * 60000);
  const taipei = new Date(sharedAt.getTime() + 8 * 3600000);
  const semesters = readTerms(r, taipei.getUTCFullYear() - 1911 - Number(taipei.getUTCMonth() < 7));
  const studentId = readStudent(r, Number(semesters.at(-1)!.slice(0, 3)));
  const departments = readHeads(r);
  const memberships = departments.map(() => departments.length > 1 && semesters.length > 1
    ? r.subset(semesters.length, false) : semesters.map((_, i) => i));
  const terms = semesters.map((semester, i) => {
    const present = departments.filter((_, j) => memberships[j].includes(i));
    check(present.length);
    const counts = present.map(() => r.gamma(64));
    check(counts.reduce((sum, n) => sum + n, 0) <= 64);
    return { semester, courseNos: present.flatMap((head, j) => readCourses(r, head, counts[j])).sort() };
  });
  const remainder = r.pos % 31;
  const padding = remainder > 25 ? 31 - remainder : (5 - remainder % 5) % 5;
  check(r.data.slice(r.pos) === "0".repeat(padding));
  return { sharedAt, studentId, terms };
}

function tat(code: string): SharedTimetable {
  if (/^TAT[03-9]/.test(code)) throw new ShareCodeError("newer");
  check(/^TAT[12]\d{3}[0-9A-Z]/.test(code));
  const semester = code.slice(4, 8);
  const studentId = code.slice(8, 17).replace(/ +$/, "");
  check(/^[0-9A-Z]*$/.test(studentId));
  const courses = code.slice(17);
  const courseNos = courses ? courses.split("-").map(chunk => {
    const [id, ...days] = chunk.split(".");
    check(id.length === 9 && course.test(id) && days.every(day => /^[1-7][1-9NABCD]+$/.test(day)));
    return id;
  }) : [];
  check(new Set(courseNos).size === courseNos.length);
  return { studentId, terms: [{ semester, courseNos }] };
}

export function decodeTimetableShare(text: string) {
  try { text = decodeURIComponent(text); } catch { /* Mac retains the original text. */ }
  const address = text.trim().toUpperCase().split(/[?#]/, 1)[0].replace(/^HTTPS?:\/\//, "");
  if (/^SHARE\.TIGERDUCK\.APP(?:\/|$)/.test(address)) {
    const path = address.slice("SHARE.TIGERDUCK.APP".length);
    if (path.startsWith("/PENPAL/")) {
      const code = path.slice("/PENPAL/".length).replace(/\/$/, "");
      if (/^[0-9A-HJ-KM-NP-TV-Z]{26}$/.test(code)) throw new ShareCodeError("pairing");
      throw new ShareCodeError("damaged");
    }
    if (path.startsWith("/CLASSTABLE/")) return packed(path.slice(12).replace(/\/$/, ""));
    if (/^\/[A-Z0-9]+\//.test(path)) throw new ShareCodeError("newer");
    throw new ShareCodeError("damaged");
  }
  const tatAddress = "NTUST-TAT.WEB.APP/S/";
  if (address.startsWith(tatAddress)) return tat(address.slice(tatAddress.length).replace(/\/$/, ""));
  const last = address.split("/").filter(Boolean).at(-1) ?? "";
  try { return last.startsWith("TAT") ? tat(last) : packed(last); }
  catch { throw new ShareCodeError("unrelated"); }
}
