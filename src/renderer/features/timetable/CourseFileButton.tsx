import { useState } from "react";
import { useLocalization } from "../../localization";

export function CourseFileButton({ semester, courseNo, url, label, source }: {
  semester: string; courseNo: string; url: string; label: string; source: "materials" | "news";
}) {
  const { messages } = useLocalization();
  const [failed, setFailed] = useState(false);
  return <>
    <button type="button" onClick={() => {
      setFailed(false);
      void window.tigerDuck.openCourseFile(semester, courseNo, url, source).catch(() => setFailed(true));
    }}>{label}</button>
    {failed && <span role="alert">{messages.error_invalid_server_response}</span>}
  </>;
}
