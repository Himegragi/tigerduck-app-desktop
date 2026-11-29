// ADR 0023, version 1. The desktop share dialog exports the displayed semester.
const prefix = "HTTPS://SHARE.TIGERDUCK.APP/CLASSTABLE/1";
const knownHeads = ("3N 3NG 3T 3TG AC AD AI AS AT BA BB BE CC CE CH CI CS CT CX DT EC EE EN EO EP ES ET FB FE FL FN GD " +
  "GE HC IB IC IM IS MA MB ME MG MI PA PE RD SD SI TB TC TE TM TU TX VE ZA").split(" ");

function bits(value: number | bigint, width: number) {
  return width === 0 ? "" : value.toString(2).padStart(width, "0");
}

function gamma(value: number) {
  const binary = value.toString(2);
  return "0".repeat(binary.length - 1) + binary;
}

function characters(text: string) {
  return [...text].map((char) => bits(parseInt(char, 36), 6)).join("");
}

function semesterBits(term: string, sharedAt: Date) {
  const taipei = new Date(sharedAt.getTime() + 8 * 3600_000);
  const year = Number(term.slice(0, 3));
  const distance = taipei.getUTCFullYear() - 1911 - Number(taipei.getUTCMonth() < 7) - year;
  const kind = "12H".indexOf(term[3]);
  if (kind < 0 || distance < -1) return "11" + bits(year, 10) + characters(term[3]);
  const distanceCode = distance === -1 ? 2 : distance === 0 ? 1 : distance + 2;
  return "01" + gamma(distanceCode) + bits(kind, 2);
}

function studentBits(id: string, year: number) {
  const match = /^([A-Z])(\d{3})(\d{5})$/.exec(id);
  if (!match || Number(match[2]) > year) return "1" + gamma(id.length) + characters(id);
  const letter = match[1];
  const short = "BMD".indexOf(letter);
  const letterBits = short < 0 ? "111" + bits(letter.charCodeAt(0) - 65, 5) : "1".repeat(short) + "0";
  return "0" + letterBits + gamma(year - Number(match[2]) + 1) + bits(Number(match[3]), 17);
}

function choose(n: number, k: number) {
  let value = 1n;
  for (let i = 1; i <= k; i++) value = value * BigInt(n - i + 1) / BigInt(i);
  return value;
}

function headValue(head: string) {
  const last = head.charCodeAt(head.length - 1) - 65;
  if (/^3[A-Z]$/.test(head)) return 1352 + last;
  return (head.length === 3 ? 676 : 0) + (head.charCodeAt(head.length - 2) - 65) * 26 + last;
}

function levelBits(level: number, previous?: number) {
  if (previous === level) return "0";
  if (previous !== undefined && level === previous + 1) return "10";
  const absolute = level >= 1 && level <= 4 ? "0" + bits(level - 1, 2) : level === 5 ? "10" : "11" + bits(level, 4);
  return (previous === undefined ? "" : "11") + absolute;
}

function tailBits(tails: string[]) {
  let previous: number | undefined;
  return tails.sort().map((tail) => {
    const serial = Number(tail.slice(-2));
    if (serial > 0) {
      if (/^\d{4}[37]\d{2}$/.test(tail)) {
        const level = Number(tail[0]);
        const encoded = "0" + levelBits(level, previous) + bits(Number(tail.slice(1, 4)), 10);
        previous = level;
        return encoded + (tail[4] === "7" ? "1" : "0") + gamma(serial);
      }
      if (/^\d{3}[AB]0\d{2}$/.test(tail)) {
        return "100" + bits(Number(tail.slice(0, 3)), 10) + (tail[3] === "B" ? "1" : "0") + gamma(serial);
      }
      if (/^G\d{3}3\d{2}$/.test(tail)) return "101" + bits(Number(tail.slice(1, 4)), 10) + gamma(serial);
      if (/^\d{3}7\d{2}$/.test(tail)) return "110" + bits(Number(tail.slice(0, 3)), 10) + gamma(serial);
    }
    if (/^\d{7}$/.test(tail)) return "1110" + bits(Number(tail), 24);
    return "1111" + bits(tail.length - 6, 1) + characters(tail);
  }).join("");
}

function courseBits(numbers: string[]) {
  const groups = new Map<string, string[]>();
  let count = 0;
  for (const number of new Set(numbers.map((code) => code.toUpperCase()))) {
    const match = /^(3[A-Z]{2}|[A-Z]{2}|3[A-Z])([0-9A-Z]{6,7})$/.exec(number);
    if (!match) continue;
    const [, head, tail] = match;
    const tails = groups.get(head) ?? [];
    tails.push(tail);
    groups.set(head, tails);
    count++;
  }
  if (count === 0 || count > 64) return;
  const known = knownHeads.filter((head) => groups.has(head));
  const unknown = [...groups.keys()].filter((head) => !knownHeads.includes(head)).sort((a, b) => headValue(a) - headValue(b));
  const rank = known.reduce((sum, head, i) => sum + choose(knownHeads.indexOf(head), i + 1), 0n);
  const maxRank = choose(knownHeads.length, known.length) - 1n;
  const heads = gamma(known.length + 1) + bits(rank, maxRank === 0n ? 0 : maxRank.toString(2).length) +
    gamma(unknown.length + 1) + unknown.map((head) => bits(headValue(head), 11)).join("");
  const tails = [...known, ...unknown].map((head) => groups.get(head)!);
  return heads + tails.map((group) => gamma(group.length)).join("") + tails.map(tailBits).join("");
}

function checksummedLink(data: string) {
  const remainder = (32 + data.length) % 31;
  const padded = data + "0".repeat(remainder > 25 ? 31 - remainder : (5 - remainder % 5) % 5);
  const bytes = [...new TextEncoder().encode(prefix)];
  for (let i = 0; i < padded.length; i += 8) bytes.push(parseInt(padded.slice(i, i + 8).padEnd(8, "0"), 2));
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  const payload = bits(~crc >>> 0, 32) + padded;
  let link = prefix;
  for (let i = 0; i < payload.length; i += 31) {
    const group = payload.slice(i, i + 31);
    link += parseInt(group, 2).toString(36).toUpperCase().padStart(Math.floor(group.length / 5), "0");
  }
  // The QR payload uses uppercase. Mac normalizes the scheme and host for the clipboard.
  return new URL(link).href;
}

export function timetableShareLink(studentId: string, term: string, courseNumbers: string[], sharedAt: Date) {
  const id = studentId.toUpperCase();
  const semester = term.toUpperCase();
  const minutes = Math.floor((sharedAt.getTime() - Date.parse("2024-01-01T00:00:00+08:00")) / 60000);
  if (!/^[0-9A-Z]{1,16}$/.test(id) || !/^\d{3}[0-9A-Z]$/.test(semester) || !(minutes >= 0 && minutes < 2 ** 24)) return;
  const courses = courseBits(courseNumbers);
  if (courses) return checksummedLink(bits(minutes, 24) + semesterBits(semester, sharedAt) +
    studentBits(id, Number(semester.slice(0, 3))) + courses);
}
