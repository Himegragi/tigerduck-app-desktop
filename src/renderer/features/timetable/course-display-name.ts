import abbreviations from "../../../../name-abbr/class-name-abbr.json";
import { customCourseName, type CourseLanguage, type CourseOverride } from "../../../shared/course-overrides";
import { useDeviceSettings } from "../../device-settings";

const courseNames = new Map<string, string>(Object.entries(abbreviations));

export function useCourseDisplayName(language: CourseLanguage) {
  const settings = useDeviceSettings();
  return (schoolName: string, override?: CourseOverride) => {
    const custom = customCourseName(override, language);
    if (custom != null) return custom;
    return language === "en" && settings?.useEnglishCourseAbbreviation
      ? courseNames.get(schoolName) ?? schoolName
      : schoolName;
  };
}
