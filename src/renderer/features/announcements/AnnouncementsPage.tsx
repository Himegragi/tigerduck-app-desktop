import { useEffect, useState } from "react";
import { mergeBulletinPages, type BulletinPage, type BulletinSummary } from "../../../shared/bulletins";
import { useMessages } from "../../localization";
import { BulletinDetailPane } from "./BulletinDetailPane";
import { BulletinFilters, type BulletinFilterSelection } from "./BulletinFilters";
import { BulletinMetadata } from "./bulletin-metadata";
import "./announcements.css";

interface PageRequest {
  cursor: number | null;
}

export function AnnouncementsPage() {
  const messages = useMessages();
  const [page, setPage] = useState<BulletinPage>();
  const [cacheLoaded, setCacheLoaded] = useState(false);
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
      <section className="bulletin-list" aria-label={messages.feature_announcements}>
        <BulletinFilters selection={filters} onChange={setFilters} />
        {!page && request && <p role="status">{messages.desktop_bulletins_loading}</p>}
        {!hasFilters && page?.items.length === 0 && <p>{messages.desktop_bulletins_empty}</p>}
        {hasFilters && page && visibleBulletins?.length === 0 && (
          <p role="status">
            {page.nextCursor === null
              ? messages.bulletin_no_match_message
              : messages.desktop_bulletins_no_filter_matches_loaded}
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
            <p role="alert">{failedRequest.cursor === null
              ? messages.bulletin_load_failed_title
              : messages.desktop_bulletins_load_more_failed}</p>
            <button
              type="button"
              className="bulletin-action"
              onClick={() => {
                setFailedRequest(null);
                setRequest(failedRequest);
              }}
            >
              {messages.action_retry}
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
              {request ? messages.desktop_bulletins_loading : messages.desktop_bulletins_load_more}
            </button>
          </div>
        )}
      </section>
      <section className="bulletin-detail" aria-label={messages.desktop_bulletins_detail_label}>
        {selected
          ? <BulletinDetailPane key={selected.id} selected={selected} />
          : <p>{messages.desktop_bulletins_select_one}</p>}
      </section>
    </div>
  );
}
