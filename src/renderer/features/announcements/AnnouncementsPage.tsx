import { useEffect, useState } from "react";
import type { BulletinPage, BulletinSummary } from "../../../shared/bulletins";
import { BulletinDetailPane } from "./BulletinDetailPane";
import { BulletinMetadata } from "./bulletin-metadata";
import "./announcements.css";

export function AnnouncementsPage() {
  const [page, setPage] = useState<BulletinPage>();
  const [selected, setSelected] = useState<BulletinSummary>();

  useEffect(() => {
    let active = true;
    void window.tigerDuck.listBulletins().then((result) => {
      if (active) setPage(result);
    }, () => {
      if (active) setPage({ items: [], nextCursor: null });
    });
    return () => { active = false; };
  }, []);

  return (
    <div className="bulletins">
      <section className="bulletin-list" aria-label="公告列表">
        {!page && <p role="status">正在載入公告…</p>}
        {page?.items.length === 0 && <p>目前沒有公告。</p>}
        <ul>
          {page?.items.map((bulletin) => (
            <li key={bulletin.id}>
              <button
                type="button"
                className="bulletin-row"
                aria-current={selected?.id === bulletin.id}
                onClick={() => setSelected(bulletin)}
              >
                <strong>{bulletin.title}</strong>
                <BulletinMetadata bulletin={bulletin} />
              </button>
            </li>
          ))}
        </ul>
      </section>
      <section className="bulletin-detail" aria-label="公告內容">
        {selected ? <BulletinDetailPane key={selected.id} selected={selected} /> : <p>選取公告以閱讀內容。</p>}
      </section>
    </div>
  );
}
