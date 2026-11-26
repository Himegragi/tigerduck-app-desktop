import { useEffect, useState } from "react";
import { mergeBulletinPages, type BulletinPage, type BulletinSummary } from "../../../shared/bulletins";
import { BulletinDetailPane } from "./BulletinDetailPane";
import { BulletinMetadata } from "./bulletin-metadata";
import "./announcements.css";

interface PageRequest {
  cursor: number | null;
}

export function AnnouncementsPage() {
  const [page, setPage] = useState<BulletinPage>();
  const [cacheLoaded, setCacheLoaded] = useState(false);
  const [selected, setSelected] = useState<BulletinSummary>();
  const [request, setRequest] = useState<PageRequest | null>({ cursor: null });
  const [failedRequest, setFailedRequest] = useState<PageRequest | null>(null);

  useEffect(() => {
    let active = true;
    void window.tigerDuck.getCachedBulletinList().then((snapshot) => {
      if (active) setPage(snapshot?.data);
    }).finally(() => {
      if (active) setCacheLoaded(true);
    }).catch(() => {});
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!cacheLoaded || !request) return;
    let active = true;
    void window.tigerDuck.listBulletins(request.cursor).then((result) => {
      if (!active) return;
      setPage((previous) => mergeBulletinPages(request.cursor === null ? undefined : previous, result));
      setRequest(null);
    }, () => {
      if (!active) return;
      setFailedRequest(request);
      setRequest(null);
    });
    return () => { active = false; };
  }, [cacheLoaded, request]);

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
        {failedRequest && (
          <div className="bulletin-list-footer">
            <p role="alert">{failedRequest.cursor === null ? "無法載入公告列表。" : "無法載入更多公告。"}</p>
            <button
              type="button"
              className="bulletin-action"
              onClick={() => {
                setFailedRequest(null);
                setRequest(failedRequest);
              }}
            >
              重試
            </button>
          </div>
        )}
        {!failedRequest && page?.nextCursor != null && (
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
