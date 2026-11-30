import { Fragment, useState } from "react";
import { useLocalization } from "../../localization";
import type { CourseMaterialSection } from "../../../shared/course-materials";

export function CourseMaterials({ sections, semester, courseNo }: {
  sections: CourseMaterialSection[]; semester: string; courseNo: string;
}) {
  const { messages } = useLocalization();
  const [failed, setFailed] = useState(false);
  function fileButton(label: string, url: string) {
    return <button type="button" onClick={() => {
      setFailed(false);
      void window.tigerDuck.openCourseFile(semester, courseNo, url).catch(() => setFailed(true));
    }}>{label}</button>;
  }
  return <>{failed && <p role="alert">{messages.error_invalid_server_response}</p>}
    {sections.map(section => <section key={section.id}>
    {section.name && <h3>{section.name}</h3>}
    <ul className="course-material-list">{section.materials.map(item => <Fragment key={item.id}>
      <li>{!item.folderFiles && item.files?.[0] ? fileButton(item.name, item.files[0].url) : item.name}
        {item.folderFiles && <small>{item.folderFiles.length}</small>}</li>
      {item.folderFiles && item.files?.map(file => <li className="folder-file" key={file.url}>{fileButton(file.name, file.url)}</li>)}
    </Fragment>)}</ul>
  </section>)}</>;
}
