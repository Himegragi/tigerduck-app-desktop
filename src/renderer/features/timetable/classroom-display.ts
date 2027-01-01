import abbreviations from "../../../../name-abbr/classroom-name-abbr.json";
import type { ClassroomDisplayMode } from "../../../shared/device-settings";
import { useDeviceSettings } from "../../device-settings";

const rooms = new Map(Object.entries(abbreviations).map(([key, entry]) => [key, {
  original: entry.shortened_name.trim() || key,
  pinyin: entry.pinyin.trim(),
  translated: entry.translated.trim(),
}]));
// A school response can already contain a display form. Prefer exact school names over aliases.
for (const key of Object.keys(abbreviations)) {
  const entry = rooms.get(key)!;
  for (const alias of Object.values(entry)) {
    if (alias && !rooms.has(alias)) rooms.set(alias, entry);
  }
}

function formatRoom(room: string, mode: ClassroomDisplayMode) {
  function lookup(part: string) {
    const entry = rooms.get(part);
    if (!entry) return undefined;
    return entry[mode] || entry.original;
  }
  const whole = lookup(room.trim());
  if (whole) return whole;
  return room.split(/[、，,]/u).map(part => part.trim()).filter(Boolean)
    .map(part => lookup(part) ?? part).join(", ");
}

export function useClassroomDisplay() {
  const settings = useDeviceSettings();
  const mode = settings?.classroomMandarinDisplay ?? "original";
  const enabled = settings?.useEnglishClassroomAbbreviation || mode !== "original";
  return (room: string) => enabled && room.trim() ? formatRoom(room, mode) : room;
}
