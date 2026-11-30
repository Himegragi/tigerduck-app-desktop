import { Folder } from "lucide-react";
import type { CourseMaterialSection } from "../../../shared/course-materials";

export function CourseMaterials({ sections, openFolder }: {
  sections: CourseMaterialSection[];
  openFolder: (id: number) => void;
}) {
  return sections.map(section => <section key={section.id}>
    {section.name && <h3>{section.name}</h3>}
    <ul className="course-material-list">{section.materials.map(item => <li key={item.id}>
      {item.folderFiles ? <button type="button" id={`course-folder-${item.id}`} onClick={() => openFolder(item.id)}>
        <Folder size={18} aria-hidden="true" />{item.name}<small>{item.folderFiles.length}</small>
      </button> : item.name}
    </li>)}</ul>
  </section>);
}
