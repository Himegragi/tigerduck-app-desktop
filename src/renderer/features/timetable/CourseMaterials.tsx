import { Fragment, useState, type MouseEvent } from "react";
import type { CourseMaterial, CourseMaterialSection } from "../../../shared/course-materials";
import { ContextMenu, contextMenuPosition, type ContextMenuPosition } from "../../components/ContextMenu";
import { useLocalization } from "../../localization";

export function CourseMaterials({ sections }: { sections: CourseMaterialSection[] }) {
  const { messages } = useLocalization();
  const [menu, setMenu] = useState<{
    item: CourseMaterial; label: string; position: ContextMenuPosition; container?: HTMLElement;
  }>();
  function fileRow(item: CourseMaterial, label: string, folderChild = false) {
    const showMenu = (event: MouseEvent<HTMLLIElement>) => {
      event.preventDefault();
      event.currentTarget.focus();
      setMenu({ item, label, position: contextMenuPosition(event), container: event.currentTarget.closest("dialog") ?? undefined });
    };
    return <li className={folderChild ? "folder-file" : undefined} tabIndex={0} aria-haspopup="menu"
      onContextMenu={showMenu}>{label}</li>;
  }
  return <>{sections.map(section => <section key={section.id}>
    {section.name && <h3>{section.name}</h3>}
    <ul className="course-material-list">{section.materials.map(item => <Fragment key={item.id}>
      {item.folderFiles ? <>
        <li>{item.name}<small>{item.folderFiles.length}</small></li>
        {item.folderFiles.map((file, index) => <Fragment key={index}>{fileRow(item, file, true)}</Fragment>)}
      </> : fileRow(item, item.name)}
    </Fragment>)}</ul>
  </section>)}
    {menu && <ContextMenu label={menu.label} container={menu.container} position={menu.position}
      onClose={() => setMenu(undefined)} entries={[{ label: messages.action_open_in_moodle,
        onSelect: () => void window.tigerDuck.openCourseMaterial(menu.item.module, menu.item.id).catch(() => {}),
      }]} />}
  </>;
}
