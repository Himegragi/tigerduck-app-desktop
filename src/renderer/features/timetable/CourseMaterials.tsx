import { Fragment, useState } from "react";
import type { CourseMaterialSection } from "../../../shared/course-materials";
import { useLocalization } from "../../localization";

export function CourseMaterials({ sections }: { sections: CourseMaterialSection[] }) {
  const { messages, locale } = useLocalization();
  const [query, setQuery] = useState("");
  const fold = (text: string) => text.toLocaleLowerCase(locale).normalize("NFD").replace(/\p{M}/gu, "");
  const needle = fold(query.trim());
  const matches = (text: string) => fold(text).includes(needle);
  const visible = needle ? sections.flatMap(section => {
    if (matches(section.name)) return [section];
    const materials = section.materials.flatMap(item => {
      if (matches(item.name) || (item.filename && matches(item.filename))) return [item];
      const folderFiles = item.folderFiles?.filter(matches);
      return folderFiles?.length ? [{ ...item, folderFiles }] : [];
    });
    return materials.length ? [{ ...section, materials }] : [];
  }) : sections;

  return <>
    <input type="search" value={query} onChange={event => setQuery(event.target.value)}
      aria-label={messages.action_search} placeholder={messages.action_search} />
    {needle && !visible.length && <p role="status">{messages.desktop_bulletins_no_matches}</p>}
    {visible.map(section => <section key={section.id}>
      {section.name && <h3>{section.name}</h3>}
      <ul className="course-material-list">{section.materials.map(item => <Fragment key={item.id}>
        <li>{item.name}{item.folderFiles && <small>{item.folderFiles.length}</small>}</li>
        {item.folderFiles?.map((file, index) => <li className="folder-file" key={index}>{file}</li>)}
      </Fragment>)}</ul>
    </section>)}
  </>;
}
