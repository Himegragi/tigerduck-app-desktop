import { Fragment } from "react";
import type { CourseEnrollment } from "../../../shared/timetable";
import { useLocalization } from "../../localization";

export function CourseEnrollmentRows({ enrollment }: { enrollment: CourseEnrollment }) {
  const { locale, messages } = useLocalization();
  const duration = new Map([
    ["F", messages.course_detail_duration_full_year], ["H", messages.course_detail_duration_one_semester],
  ]).get(enrollment.allYear.toUpperCase());
  const courseType = new Map([
    ["R", messages.course_detail_require_option_required], ["E", messages.course_detail_require_option_elective],
  ]).get(enrollment.requireOption.toUpperCase());
  const rows = [
    [messages.course_detail_dimension_label, enrollment.dimension],
    [messages.course_detail_duration_label, duration],
    [messages.course_detail_require_option_label, courseType],
    [messages.course_detail_credits_label, enrollment.credits.toLocaleString(locale, { maximumFractionDigits: 2 })],
    [messages.course_detail_enrollment_label, enrollment.enrolledCount === undefined ? undefined :
      `${enrollment.enrolledCount} / ${enrollment.maxCount}`],
  ];
  return (
    <dl className="course-enrollment">
      {rows.map(([label, value]) => value && <Fragment key={label}><dt>{label}</dt><dd>{value}</dd></Fragment>)}
    </dl>
  );
}
