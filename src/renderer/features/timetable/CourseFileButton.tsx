import type { CourseDownloadProgress } from "../../../shared/course-materials";
import { useEffect, useRef, useState } from "react";
import { useLocalization } from "../../localization";

export function useCourseDownloads() {
  const [downloads, setDownloads] = useState<CourseDownloadProgress[]>([]);
  useEffect(() => {
    let useSnapshot = true;
    const unsubscribe = window.tigerDuck.onCourseDownloadsChanged(progress => {
      useSnapshot = false;
      setDownloads(progress);
    });
    void window.tigerDuck.getCourseDownloads().then(progress => {
      if (useSnapshot) setDownloads(progress);
    });
    return () => { useSnapshot = false; unsubscribe(); };
  }, []);
  return downloads;
}

export function CourseFileButton({ downloads, semester, courseNo, url, label, source }: {
  downloads: CourseDownloadProgress[]; semester: string; courseNo: string; url: string; label: string; source: "materials" | "news";
}) {
  const { messages } = useLocalization();
  const [failed, setFailed] = useState(false);
  const dragged = useRef(false);
  const courseKey = semester.replaceAll(" ", "").toUpperCase() + courseNo;
  const transfer = downloads.find(d => d.url === url && d.courseKey === courseKey);
  return <>
    <button type="button" aria-label={transfer ? `${messages.action_cancel} ${label}` : undefined} draggable={source === "materials" && !transfer}
      onPointerDown={() => { dragged.current = false; }}
      onDragStart={event => {
        event.preventDefault();
        if (source !== "materials" || transfer) return;
        dragged.current = true;
        void window.tigerDuck.dragCourseFile(semester, courseNo, url).catch(() => setFailed(true));
      }} onClick={event => {
      if (event.detail && dragged.current) return;
      setFailed(false);
      void window.tigerDuck.openCourseFile(semester, courseNo, url, !!transfer, source).catch(() => setFailed(true));
    }}>{label}{transfer && <svg className="course-download-ring" viewBox="0 0 20 20"
      role="progressbar" aria-label={label} aria-valuenow={transfer.percent ?? undefined}>
      <circle className="track" cx="10" cy="10" r="8" />
      <circle cx="10" cy="10" r="8" pathLength="100" strokeDasharray={`${transfer.percent ?? 25} 100`} />
    </svg>}</button>
    {failed && <span role="alert">{messages.error_invalid_server_response}</span>}
  </>;
}
