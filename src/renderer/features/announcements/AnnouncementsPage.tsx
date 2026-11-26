import { useEffect, useState } from "react";
import type { BulletinPage, BulletinSummary } from "../../../shared/bulletins";
import { BulletinDetailPane } from "./BulletinDetailPane";
import { BulletinMetadata } from "./bulletin-metadata";
import "./announcements.css";

export function AnnouncementsPage() {
  const [page, setPage] = useState<BulletinPage>();
  const [selected, setSelected] = useState<BulletinSummary>();
  const [request, setRequest] = useState<{ cursor: number | null } | null>({ cursor: null });

  useEffect(() => {
    if (!request) return;
    let active = true;
    void window.tigerDuck.listBulletins(request.cursor).then((result) => {
      if (!active) return;
      setPage((previous) => {
        const items = new Map(previous?.items.map((bulletin) => [bulletin.id, bulletin]));
        for (const bulletin of result.items) items.set(bulletin.id, bulletin);
        return { items: [...items.values()], nextCursor: result.nextCursor };
      });
      setRequest(null);
    }, () => {
      if (!active) return;
      setPage((previous) => previous ?? { items: [], nextCursor: null });
      setRequest(null);
    });
    return () => { active = false; };
  }, [request]);

  return (
    <div className="bulletins">
      <section className="bulletin-list" aria-label="公告列表">
        {!page && request && <p role="status">正在載入公告…</p>}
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
        {page?.nextCursor != null && (
          <div className="bulletin-list-footer">
            <button
              type="button"
              className="bulletin-action"
              onClick={() => setRequest({ cursor: page.nextCursor })}
              disabled={request !== null}
            >
              {request ? "正在載入…" : "載入更多"}
            </button>
          </div>
        )}
      </section>
      <section className="bulletin-detail" aria-label="公告內容">
        {selected ? <BulletinDetailPane key={selected.id} selected={selected} /> : <p>選取公告以閱讀內容。</p>}
      </section>
    </div>
  );
}
