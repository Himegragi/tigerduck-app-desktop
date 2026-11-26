import { useEffect, useState } from "react";
import type { BulletinPage, BulletinSummary } from "../../../shared/bulletins";
import { BulletinDetailPane } from "./BulletinDetailPane";
import { BulletinFilters, type BulletinFilterSelection } from "./BulletinFilters";
import { BulletinMetadata } from "./bulletin-metadata";
import "./announcements.css";

interface PageRequest {
  cursor: number | null;
}

export function AnnouncementsPage() {
  const [page, setPage] = useState<BulletinPage>();
  const [selected, setSelected] = useState<BulletinSummary>();
  const [request, setRequest] = useState<PageRequest | null>({ cursor: null });
  const [failedRequest, setFailedRequest] = useState<PageRequest | null>(null);
  const [filters, setFilters] = useState<BulletinFilterSelection>({ orgs: [], tags: [] });

  const hasFilters = filters.orgs.length > 0 || filters.tags.length > 0;
  const visibleBulletins = page?.items.filter(({ canonicalOrg, contentTags }) => (
    (filters.orgs.length === 0 || (canonicalOrg !== null && filters.orgs.includes(canonicalOrg))) &&
    (filters.tags.length === 0 || contentTags.some((tag) => filters.tags.includes(tag)))
  ));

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

  return (
    <div className="bulletins">
      <section className="bulletin-list" aria-label="公告列表">
        <BulletinFilters selection={filters} onChange={setFilters} />
        {!page && request && <p role="status">正在載入公告…</p>}
        {!hasFilters && page?.items.length === 0 && <p>目前沒有公告。</p>}
        {hasFilters && page && visibleBulletins?.length === 0 && (
          <p role="status">
            {page.nextCursor === null
              ? "沒有符合篩選條件的公告。"
              : "已載入的公告中，沒有符合篩選條件的公告。"}
          </p>
        )}
        <ul>
          {visibleBulletins?.map((bulletin) => (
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
