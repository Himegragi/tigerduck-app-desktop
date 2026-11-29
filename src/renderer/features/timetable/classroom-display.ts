import abbreviations from "../../../../name-abbr/classroom-name-abbr.json";
import { useDeviceSettings } from "../../device-settings";

const shortNames = new Map(Object.entries(abbreviations).map(([room, entry]) => [room, entry.shortened_name.trim()]));

function shorten(room: string) {
  const whole = shortNames.get(room.trim());
  if (whole) return whole;
  return room.split(/[、，,]/u).map(part => part.trim()).filter(Boolean)
    .map(part => shortNames.get(part) || part).join(", ");
}

export function useClassroomDisplay() {
  const enabled = useDeviceSettings()?.useEnglishClassroomAbbreviation;
  return (room: string) => enabled && room.trim() ? shorten(room) : room;
}
