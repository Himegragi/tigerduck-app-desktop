import { useEffect, useState } from "react";
import type { BulletinPage } from "../../../shared/bulletins";
import { BulletinMetadata } from "./bulletin-metadata";
import "./announcements.css";

export function AnnouncementsPage() {
  const [page, setPage] = useState<BulletinPage>();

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
    <section className="bulletin-list" aria-label="公告列表">
      {!page && <p role="status">正在載入公告…</p>}
      {page?.items.length === 0 && <p>目前沒有公告。</p>}
      <ul>
        {page?.items.map((bulletin) => (
          <li key={bulletin.id}>
            <button type="button" className="bulletin-row">
              <strong>{bulletin.title}</strong>
              <BulletinMetadata bulletin={bulletin} />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
