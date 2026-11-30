import { Fragment, useLayoutEffect, useRef } from "react";
import type { CourseMaterialsPage } from "../../../shared/course-materials";
import { currentMaterialSection } from "./current-material-section";

export function CourseMaterials({ sections, weeklyStart }: CourseMaterialsPage) {
  const current = currentMaterialSection(sections, weeklyStart);
  const target = useRef<HTMLElement>(null);
  const positioned = useRef(false);
  useLayoutEffect(() => {
    if (positioned.current || !target.current) return;
    target.current.scrollIntoView({ block: "start" });
    positioned.current = true;
  }, [current]);
  return sections.map(section => <section key={section.id} ref={section.id === current ? target : undefined}>
    {section.name && <h3>{section.name}</h3>}
    <ul className="course-material-list">{section.materials.map(item => <Fragment key={item.id}>
      <li>{item.name}{item.folderFiles && <small>{item.folderFiles.length}</small>}</li>
      {item.folderFiles?.map((file, index) => <li className="folder-file" key={index}>{file}</li>)}
    </Fragment>)}</ul>
  </section>);
}
