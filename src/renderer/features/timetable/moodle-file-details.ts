import type { MoodleFile } from "../../../shared/course-materials";

const taipei = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit" });
/** Mac's `moodleDateString`: the day in Taipei, with the year only when it is not this one. */
function moodleDate(time: number) {
  const parts = (value: number) => Object.fromEntries(taipei.formatToParts(value).map(part => [part.type, part.value]));
  const { year, month, day } = parts(time);
  return `${year === parts(Date.now()).year ? "" : year + "/"}${month}/${day}`;
}

/** A size as Mac's `ByteCountFormatter` writes a file's: counted in thousands, finer the larger the unit. */
function fileSize(bytes: number, locale: string) {
  if (bytes === 0) return "0 KB";
  if (bytes < 1000) return new Intl.NumberFormat(locale, { style: "unit", unit: "byte", unitDisplay: "long" }).format(bytes);
  const units = [["KB", 0], ["MB", 1], ["GB", 2]] as const;
  let value = bytes / 1000;
  let index = 0;
  while (index < units.length - 1 && Number(value.toFixed(units[index][1])) >= 1000) {
    value /= 1000;
    index += 1;
  }
  const [unit, digits] = units[index];
  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(value)} ${unit}`;
}

/** Mac's `MoodleFileKind.typeLabel`: the extension, when it reads as one. */
function typeLabel(name: string) {
  const tar = /\.tar\.(gz|bz2|xz)$/i.exec(name)?.[1].toLowerCase();
  if (tar) return { gz: "TGZ", bz2: "TBZ2", xz: "TXZ" }[tar];
  const extension = /.\.([A-Za-z0-9]{1,5})$/.exec(name)?.[1];
  return extension && /[A-Za-z]/.test(extension) ? extension.toUpperCase() : undefined;
}

/** What Mac's `MoodleFileRow` says under a file's name, leaving out what is not known. */
export function fileDetails(file: MoodleFile, locale: string) {
  return [
    file.modified === undefined ? undefined : moodleDate(file.modified * 1000),
    file.size === undefined ? undefined : fileSize(file.size, locale),
    typeLabel(file.name),
  ].filter(Boolean).join(" · ");
}
