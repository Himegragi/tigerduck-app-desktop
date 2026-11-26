import { useEffect, useState } from "react";
import type { BulletinPage, BulletinSummary } from "../../../shared/bulletins";
import { BulletinDetailPane } from "./BulletinDetailPane";
import { BulletinListRow } from "./BulletinListRow";
import { useBulletinReadState } from "./use-bulletin-read-state";
import "./announcements.css";

interface PageRequest {
  cursor: number | null;
}

export function AnnouncementsPage() {
  const [page, setPage] = useState<BulletinPage>();
  const [selected, setSelected] = useState<BulletinSummary>();
  const [request, setRequest] = useState<PageRequest | null>({ cursor: null });
  const [failedRequest, setFailedRequest] = useState<PageRequest | null>(null);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const { readIds, readStateFailed, setRead } = useBulletinReadState();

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
      setFailedRequest(request);
      setRequest(null);
    });
    return () => { active = false; };
  }, [request]);

  const items = page?.items ?? [];
  const unreadItems = items.filter(({ id }) => !readIds?.has(id));
  const visibleItems = unreadOnly ? unreadItems : items;

  return (
    <div className="bulletins">
      <section className="bulletin-list" aria-label="公告列表">
        <div className="bulletin-read-controls">
          <label>
            <input
              type="checkbox"
              checked={unreadOnly}
              disabled={readIds === undefined}
              onChange={(event) => setUnreadOnly(event.currentTarget.checked)}
            />
            只看未讀
          </label>
          <button
            type="button"
            className="bulletin-action"
            disabled={readIds === undefined || unreadItems.length === 0}
            onClick={() => setRead(unreadItems.map(({ id }) => id), true)}
          >
            將顯示的公告標為已讀
          </button>
        </div>
        {readStateFailed && <p role="alert">無法存取公告已讀狀態。</p>}
        {!page && request && <p role="status">正在載入公告…</p>}
        {page?.items.length === 0 && <p>目前沒有公告。</p>}
        {unreadOnly && items.length > 0 && visibleItems.length === 0 && (
          <p>{page?.nextCursor != null ? "已載入的公告皆已讀。" : "目前沒有未讀公告。"}</p>
        )}
        <ul>
          {visibleItems.map((bulletin) => (
            <BulletinListRow
              key={bulletin.id}
              bulletin={bulletin}
              selected={selected?.id === bulletin.id}
              isRead={readIds?.has(bulletin.id)}
              onOpen={() => {
                setSelected(bulletin);
                setRead([bulletin.id], true);
              }}
              onSetRead={(isRead) => setRead([bulletin.id], isRead)}
            />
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
