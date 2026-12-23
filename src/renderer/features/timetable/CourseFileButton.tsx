import type { CourseDownloadProgress, CourseFileFailure } from "../../../shared/course-materials";
import type { Localization } from "../../../shared/localization.mjs";
import { useEffect, useRef, useState } from "react";
import { formatMessage, useLocalization } from "../../localization";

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

/** The words Mac's `MoodleFailure.message(for:)` gives each failure. */
function failureMessage(messages: Localization["messages"], failure: CourseFileFailure) {
  switch (failure.kind) {
    case "unreachable": return messages.error_network_unavailable;
    case "invalid-token": return messages.error_moodle_invalid_token;
    case "invalid-credentials": return messages.error_moodle_invalid_credentials;
    case "missing-credentials": return messages.error_moodle_missing_credentials;
    case "webservice-disabled": return messages.error_moodle_webservice_disabled;
    case "site-maintenance": return messages.error_moodle_site_maintenance;
    case "http-status": return formatMessage(messages.error_moodle_http_status_format, String(failure.status));
    case "malformed": return formatMessage(messages.error_moodle_malformed_response_format, failure.detail);
    case "sign-in-rejected": return failure.reason
      ? formatMessage(messages.error_moodle_sso_rejected_with_reason, failure.reason) : messages.error_moodle_sso_rejected;
    case "local": return failure.message;
  }
}

export function CourseFileButton({ downloads, semester, courseNo, url, label, source }: {
  downloads: CourseDownloadProgress[]; semester: string; courseNo: string; url: string; label: string; source: "materials" | "news";
}) {
  const { messages } = useLocalization();
  // `null` is a failure with no wording of its own.
  const [failure, setFailure] = useState<CourseFileFailure | null>();
  const report = (request: Promise<CourseFileFailure | undefined>) =>
    void request.then(result => { if (result) setFailure(result); }, () => setFailure(null));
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
    {failure !== undefined && <span role="alert">
      {failure ? failureMessage(messages, failure) : messages.error_invalid_server_response}</span>}
  </>;
}
