import abbreviations from "../../../../name-abbr/class-name-abbr.json";
import type { CourseLanguage, CourseOverride } from "../../../shared/course-overrides";
import { useDeviceSettings } from "../../device-settings";

const courseNames = new Map<string, string>(Object.entries(abbreviations));

export function useCourseDisplayName(language: CourseLanguage) {
  const settings = useDeviceSettings();
  return (schoolName: string, override?: CourseOverride) => {
    const custom = override?.names[language]?.value;
    if (custom != null) return custom;
    return language === "en" && settings?.useEnglishCourseAbbreviation
      ? courseNames.get(schoolName) ?? schoolName
      : schoolName;
  };
}
