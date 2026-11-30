import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type MouseEvent } from "react";
import type { CourseDownloadProgress, CourseMaterial, CourseMaterialsPage } from "../../../shared/course-materials";
import { ContextMenu, contextMenuPosition, type ContextMenuPosition } from "../../components/ContextMenu";
import { useLocalization } from "../../localization";
import { currentMaterialSection } from "./current-material-section";

export function CourseMaterials({ sections, weeklyStart, folder, semester, courseNo, openFolder }: CourseMaterialsPage & {
  semester: string; courseNo: string; folder?: CourseMaterial; openFolder: (id: number) => void;
}) {
  const { messages, locale } = useLocalization();
  const [query, setQuery] = useState("");
  const [failed, setFailed] = useState(false);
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
  const courseKey = semester.replaceAll(" ", "").toUpperCase() + courseNo;
  const [menu, setMenu] = useState<{
    item: CourseMaterial; downloadedUrl?: string; label: string; position: ContextMenuPosition; container?: HTMLElement;
  }>();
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
  function row(item: CourseMaterial, label: string, content: ReactNode, key: number, fileUrl?: string) {
    function showMenu(event: MouseEvent<HTMLLIElement>) {
      event.preventDefault();
      event.currentTarget.focus();
      const opened = { item, label, position: contextMenuPosition(event), container: event.currentTarget.closest("dialog") ?? undefined };
      setMenu(opened);
      if (fileUrl) void window.tigerDuck.downloadedCourseFile("check", semester, courseNo, fileUrl).then(exists => {
        if (exists) setMenu(active => active === opened ? { ...opened, downloadedUrl: fileUrl } : active);
      }).catch(() => { /* Keep the Moodle action available when local status is unknown. */ });
    }
    return <li key={key} tabIndex={0} aria-haspopup="menu" onContextMenu={showMenu}>{content}</li>;
  }
  function fileButton(label: string, url?: string) {
    if (!url) return label;
    const transfer = downloads.find(d => d.url === url && d.courseKey === courseKey);
    return <button type="button" aria-label={transfer ? `${messages.action_cancel} ${label}` : undefined} onClick={() => {
      setFailed(false);
      void window.tigerDuck.openCourseFile(semester, courseNo, url, !!transfer).catch(() => setFailed(true));
    }}>{label}{transfer && <svg className="course-download-ring" viewBox="0 0 20 20"
      role="progressbar" aria-label={label} aria-valuenow={transfer.percent ?? undefined}>
      <circle className="track" cx="10" cy="10" r="8" />
      <circle cx="10" cy="10" r="8" pathLength="100" strokeDasharray={`${transfer.percent ?? 25} 100`} />
    </svg>}</button>;
  }
  function children(item: CourseMaterial, all: boolean) {
    return item.folderFiles?.flatMap((label, index) => all || matches(label)
      ? [row(item, label, fileButton(label, item.files?.[index]?.url), index, item.files?.[index]?.url)] : []) ?? [];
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
        onClick={() => void window.tigerDuck.openCourseWebsite(link).catch(() => setFailed(true))}>{item.name}</button>
        : fileButton(item.name, file?.url), item.id, file?.url)];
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
    {menu && <ContextMenu label={menu.label} container={menu.container} position={menu.position}
      onClose={() => setMenu(undefined)} entries={[{ label: messages.action_open_in_moodle, onSelect: () =>
        void window.tigerDuck.openCourseMaterial(menu.item.module ?? (menu.item.folderFiles ? "folder" : menu.item.url ? "url" : "resource"), menu.item.id).catch(() => setFailed(true)),
      }, ...(menu.downloadedUrl ? [{ label: messages.desktop_show_in_folder, onSelect: async () => {
        try {
          if (!await window.tigerDuck.downloadedCourseFile("reveal", semester, courseNo, menu.downloadedUrl!)) setFailed(true);
        } catch { setFailed(true); }
      } }] : [])]} />}
  </>;
}
