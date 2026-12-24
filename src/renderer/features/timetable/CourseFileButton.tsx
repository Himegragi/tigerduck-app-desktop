import type { ForumFileSource } from "../../../shared/course-forums";
import type { CourseDownloadProgress } from "../../../shared/course-materials";
import type { MoodleFailure } from "../../../shared/moodle-failure";
import { useEffect, useRef, useState } from "react";
import { useLocalization } from "../../localization";
import { moodleFailureMessage } from "./moodle-failure-message";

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
  downloads: CourseDownloadProgress[]; semester: string; courseNo: string; url: string; label: string; source: "materials" | "news" | ForumFileSource;
}) {
  const { messages } = useLocalization();
  // `null` is a failure with no wording of its own.
  const [failure, setFailure] = useState<MoodleFailure | null>();
  const report = (request: Promise<MoodleFailure | undefined>) =>
    void request.then(result => { if (result) setFailure(result); }, () => setFailure(null));
  const dragged = useRef(false);
  const courseKey = semester.replaceAll(" ", "").toUpperCase() + courseNo;
  const found = downloads.find(d => d.url === url && d.courseKey === courseKey);
  // A failed download is kept by the app, so it shows again when the page is opened anew.
  const transfer = found?.failure === undefined ? found : undefined;
  const shown = found?.failure !== undefined ? found.failure : failure;
  // A kept failure the app drops, as on a cache clear, takes this button's own answer with it.
  const kept = found?.failure !== undefined;
  useEffect(() => kept ? () => setFailure(undefined) : undefined, [kept]);
  return <>
    <button type="button" aria-label={transfer ? `${messages.action_cancel} ${label}` : undefined} draggable={source === "materials" && !transfer}
      onPointerDown={() => { dragged.current = false; }}
      onDragStart={event => {
        event.preventDefault();
        if (source !== "materials" || transfer) return;
        dragged.current = true;
        report(window.tigerDuck.dragCourseFile(semester, courseNo, url));
      }} onClick={event => {
      if (event.detail && dragged.current) return;
      setFailure(undefined);
      report(window.tigerDuck.openCourseFile(semester, courseNo, url, !!transfer, source));
    }}>{label}{transfer && <svg className="course-download-ring" viewBox="0 0 20 20"
      role="progressbar" aria-label={label} aria-valuenow={transfer.percent ?? undefined}>
      <circle className="track" cx="10" cy="10" r="8" />
      <circle cx="10" cy="10" r="8" pathLength="100" strokeDasharray={`${transfer.percent ?? 25} 100`} />
    </svg>}</button>
    {shown !== undefined && <span role="alert">
      {shown ? moodleFailureMessage(messages, shown) : messages.error_invalid_server_response}</span>}
  </>;
}
