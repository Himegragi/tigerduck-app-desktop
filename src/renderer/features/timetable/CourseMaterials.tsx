import { Fragment, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { CourseDownloadProgress, CourseMaterial, CourseMaterialsPage, MoodleFile } from "../../../shared/course-materials";
import { useLocalization } from "../../localization";
import { currentMaterialSection } from "./current-material-section";
import { CourseFileButton } from "./CourseFileButton";
import { MoodleRow } from "./MoodleRow";

export function CourseMaterials({ sections, weeklyStart, folder, downloads, semester, courseNo, openFolder }: CourseMaterialsPage & {
  downloads: CourseDownloadProgress[]; semester: string; courseNo: string; folder?: CourseMaterial; openFolder: (id: number) => void;
}) {
  const { messages, locale } = useLocalization();
  const [query, setQuery] = useState("");
  const [failed, setFailed] = useState(false);
  const current = currentMaterialSection(sections, weeklyStart);
  const target = useRef<HTMLElement>(null);
  const positioned = useRef(false);
  useLayoutEffect(() => {
    if (positioned.current || !target.current) return;
    target.current.scrollIntoView({ block: "start" });
    positioned.current = true;
  }, [current]);
  const fold = (text: string) => text.toLocaleLowerCase(locale).normalize("NFD").replace(/\p{M}/gu, "");
  const needle = fold(query.trim());
  const matches = (text: string) => fold(text).includes(needle);
  /** Like Mac, doing something else on the page drops the opening of a file still downloading. */
  const forgetPendingOpen = () => { void window.tigerDuck.forgetPendingCourseFileOpen().catch(() => {}); };
  function row(item: CourseMaterial, label: string, content: ReactNode, key: number, fileUrl?: string) {
    const module = item.module ?? (item.folderFiles ? "folder" : item.url ? "url" : "resource");
    return <MoodleRow key={key} label={label} semester={semester} courseNo={courseNo} source="materials" fileUrl={fileUrl}
      openInMoodle={() => window.tigerDuck.openCourseMaterial(module, item.id)}>{content}</MoodleRow>;
  }
  function fileButton(label: string, file?: MoodleFile) {
    if (!file) return label;
    return <CourseFileButton downloads={downloads} semester={semester} courseNo={courseNo} source="materials" file={file} label={label} />;
  }
  function children(item: CourseMaterial, all: boolean) {
    return item.folderFiles?.flatMap((label, index) => all || matches(label)
      ? [row(item, label, fileButton(label, item.files?.[index]), index, item.files?.[index]?.url)] : []) ?? [];
  }
  const visible = sections.flatMap(section => {
    const rows = section.materials.flatMap(item => {
      const all = matches(section.name) || matches(item.name);
      if (item.folderFiles) {
        const found = needle ? children(item, all) : [];
        if (!all && !found.length) return [];
        return [<Fragment key={item.id}>{row(item, item.name, <button type="button" id={`course-folder-${item.id}`}
          onClick={() => openFolder(item.id)}>{item.name}<small>{needle ? found.length : item.folderFiles.length}</small></button>, item.id)}
          {found}</Fragment>];
      }
      const file = item.files?.[0];
      if (!all && !(file && matches(file.name))) return [];
      const link = item.url;
      return [row(item, item.name, link ? <button type="button"
        onClick={() => { forgetPendingOpen(); void window.tigerDuck.openCourseWebsite(link).catch(() => setFailed(true)); }}>{item.name}</button>
        : fileButton(item.name, file), item.id, file?.url)];
    });
    return rows.length ? [<section key={section.id} ref={section.id === current ? target : undefined}>
      {section.name && <h3>{section.name}</h3>}<ul className="course-material-list">{rows}</ul>
    </section>] : [];
  });
  return <>
    {failed && <p role="alert">{messages.error_invalid_server_response}</p>}
    {folder ? <ul className="course-material-list">{children(folder, true)}</ul> : <>
      <input type="search" value={query} onChange={event => setQuery(event.target.value)}
        aria-label={messages.action_search} placeholder={messages.action_search} />
      {needle && !visible.length && <p role="status">{messages.desktop_bulletins_no_matches}</p>}
      {visible}
    </>}
  </>;
}
