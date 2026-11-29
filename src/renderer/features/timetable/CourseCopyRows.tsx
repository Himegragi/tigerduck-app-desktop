import { useEffect, useState } from "react";
import type { TimetableCourse } from "../../../shared/timetable";
import { useMessages } from "../../localization";

export function CourseCopyRows({ course }: { course: TimetableCourse }) {
  const messages = useMessages();
  const [feedback, setFeedback] = useState<{ message: string }>();
  useEffect(() => {
    if (!feedback) return;
    const timer = setTimeout(() => setFeedback(undefined), 1500);
    return () => clearTimeout(timer);
  }, [feedback]);
  const rows = [
    [messages.course_detail_instructor_label, course.instructor?.trim() ?? "",
      messages.course_detail_copy_instructor, messages.course_detail_instructor_copied],
    [messages.course_detail_code_label, course.courseNo.trim(), messages.course_detail_copy_code, messages.course_detail_code_copied],
  ];
  return <div className="course-copy-rows">
    {rows.map(([label, value, hint, message]) => value
      ? <button type="button" key={label} title={hint} onClick={async () => {
        await window.tigerDuck.copyCourseDetail(value);
        setFeedback({ message });
      }}><span>{label}</span><span>{value}</span></button>
      : <div key={label}><span>{label}</span><span>—</span></div>)}
    <span role="status">{feedback?.message}</span>
  </div>;
}
