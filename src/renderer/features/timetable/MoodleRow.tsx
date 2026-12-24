import { useState, type ReactNode } from "react";
import type { ForumFileSource } from "../../../shared/course-forums";
import type { CourseDownloadProgress, MoodleFile } from "../../../shared/course-materials";
import { ContextMenu, contextMenuPosition, type ContextMenuPosition } from "../../components/ContextMenu";
import { useLocalization } from "../../localization";
import { CourseFileButton } from "./CourseFileButton";

type FileSource = "materials" | "news" | ForumFileSource;

/** A row of something on Moodle, with the menu Mac's rows have: "Show in folder" stands in for Mac's share. */
export function MoodleRow({ as: Row = "li", label, semester, courseNo, source, fileUrl, openInMoodle, children }: {
  as?: "li" | "div"; label: string; semester: string; courseNo: string; source: FileSource; fileUrl?: string;
  openInMoodle: () => Promise<void>; children: ReactNode;
}) {
  const { messages } = useLocalization();
  const [failed, setFailed] = useState(false);
  const [menu, setMenu] = useState<{ downloaded?: boolean; position: ContextMenuPosition; container?: HTMLElement }>();
  /** Like Mac, using the menu means a file still downloading is no longer the one waited for. */
  const forgetPendingOpen = () => { void window.tigerDuck.forgetPendingCourseFileOpen().catch(() => {}); };
  return <>
    <Row tabIndex={0} aria-haspopup="menu" onContextMenu={event => {
      event.preventDefault();
      event.currentTarget.focus();
      const opened = { position: contextMenuPosition(event), container: event.currentTarget.closest("dialog") ?? undefined };
      setMenu(opened);
      if (fileUrl) void window.tigerDuck.downloadedCourseFile("check", semester, courseNo, fileUrl, source).then(exists => {
        if (exists) setMenu(active => active === opened ? { ...opened, downloaded: true } : active);
      }).catch(() => { /* Keep the Moodle action available when local status is unknown. */ });
    }}>
      {children}
      {failed && <p role="alert">{messages.error_invalid_server_response}</p>}
    </Row>
    {menu && <ContextMenu label={label} container={menu.container} position={menu.position}
      onClose={() => setMenu(undefined)} entries={[{ label: messages.action_open_in_moodle, onSelect: () => {
        setFailed(false);
        forgetPendingOpen();
        void openInMoodle().catch(() => setFailed(true));
      } }, ...(menu.downloaded && fileUrl ? [{ label: messages.desktop_show_in_folder, onSelect: async () => {
        setFailed(false);
        forgetPendingOpen();
        try {
          if (!await window.tigerDuck.downloadedCourseFile("reveal", semester, courseNo, fileUrl, source)) setFailed(true);
        } catch { setFailed(true); }
      } }] : [])]} />}
  </>;
}

/** A file attached to an announcement or a post, whose "Open in Moodle" opens the discussion, as on Mac. */
export function AttachmentRow({ as, file, discussionId, downloads, semester, courseNo, source }: {
  as?: "li" | "div"; file: MoodleFile; discussionId: number; downloads: CourseDownloadProgress[];
  semester: string; courseNo: string; source: FileSource;
}) {
  return <MoodleRow as={as} label={file.name} semester={semester} courseNo={courseNo} source={source} fileUrl={file.url}
    openInMoodle={() => window.tigerDuck.openForumDiscussion(discussionId)}>
    <CourseFileButton downloads={downloads} semester={semester} courseNo={courseNo} source={source}
      file={file} label={file.name} />
  </MoodleRow>;
}
