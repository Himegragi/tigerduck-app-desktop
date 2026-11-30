import { Fragment } from "react";
import type { CourseMaterialSection } from "../../../shared/course-materials";

export function CourseMaterials({ sections }: { sections: CourseMaterialSection[] }) {
  return sections.map(section => <section key={section.id}>
    {section.name && <h3>{section.name}</h3>}
    <ul className="course-material-list">{section.materials.map(item => <Fragment key={item.id}>
      <li>{item.name}{item.folderFiles && <small>{item.folderFiles.length}</small>}</li>
      {item.folderFiles?.map((file, index) => <li className="folder-file" key={index}>{file}</li>)}
    </Fragment>)}</ul>
  </section>);
}
