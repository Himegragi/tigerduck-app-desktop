import { useEffect, useRef, useState } from "react";
import {
  mergeBulletinPages,
  type BulletinListResult,
  type BulletinPage,
  type BulletinSummary,
  type BulletinTaxonomy,
} from "../../../shared/bulletins";
import { NoNetworkNotice, SyncControls } from "../../components/SyncControls";
import { useMessages } from "../../localization";
import { BulletinDetailPane } from "./BulletinDetailPane";
import { BulletinFilters, type BulletinFilterSelection } from "./BulletinFilters";
import { BulletinListRow } from "./BulletinListRow";
import { useBulletinReadState } from "./use-bulletin-read-state";
import "./announcements.css";

interface PageRequest {
  cursor: number | null;
}

type ListFailure = Extract<BulletinListResult, { ok: false }>;
const maxPrefetchFailures = 3;

export function AnnouncementsPage() {
  const messages = useMessages();
  const [page, setPage] = useState<BulletinPage>();
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string>();
  const [cacheLoaded, setCacheLoaded] = useState(false);
  const [selected, setSelected] = useState<BulletinSummary>();
  const [request, setRequest] = useState<PageRequest | null>({ cursor: null });
  const [failure, setFailure] = useState<ListFailure["reason"]>();
  const [prefetchFailures, setPrefetchFailures] = useState(0);
  const [filters, setFilters] = useState<BulletinFilterSelection>({ orgs: [], tags: [] });
  const [taxonomy, setTaxonomy] = useState<BulletinTaxonomy | null>();
  const [taxonomyAttempt, setTaxonomyAttempt] = useState(0);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const rows = useRef<HTMLUListElement>(null);
  const { readIds, setRead } = useBulletinReadState();

  const hasFilters = filters.orgs.length > 0 || filters.tags.length > 0;
  const items = (page?.items ?? []).filter(({ canonicalOrg, contentTags }) => (
    (filters.orgs.length === 0 || (canonicalOrg !== null && filters.orgs.includes(canonicalOrg))) &&
    (filters.tags.length === 0 || contentTags.some((tag) => filters.tags.includes(tag)))
  ));

  useEffect(() => {
    let active = true;
    void window.tigerDuck.getBulletinTaxonomy().then((result) => {
      if (active) setTaxonomy(result);
    }, () => {
      if (active) setTaxonomy(null);
    });
    return () => { active = false; };
  }, [taxonomyAttempt]);

  const publisherLabels = new Map(taxonomy?.orgs.map(({ id, label }) => [id, label]));

  useEffect(() => {
    let active = true;
    void window.tigerDuck.getCachedBulletinList().then((snapshot) => {
      if (!active || !snapshot) return;
      setPage(snapshot.data);
      setLastUpdatedAt(snapshot.lastUpdatedAt);
    }).finally(() => {
      if (active) setCacheLoaded(true);
    }).catch(() => {});
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!cacheLoaded || !request) return;
    let active = true;
    void window.tigerDuck.listBulletins(request.cursor).catch((): ListFailure => ({
      ok: false, reason: "failed",
    })).then((result) => {
      if (!active) return;
      if (result.ok) {
        setPage((previous) => mergeBulletinPages(request.cursor === null ? undefined : previous, result.data));
        if (request.cursor === null) setLastUpdatedAt(result.lastUpdatedAt);
        setPrefetchFailures(0);
      } else if (request.cursor === null) {
        setFailure(result.reason);
      } else {
        console.warn("Unable to prefetch bulletin page", result.reason);
        setPrefetchFailures((previous) => previous + 1);
      }
      setRequest(null);
    });
    return () => { active = false; };
  }, [cacheLoaded, request]);

  useEffect(() => {
    const cursor = page?.nextCursor;
    if (request || failure || cursor == null || prefetchFailures >= maxPrefetchFailures) return;
    const timeout = window.setTimeout(() => setRequest({ cursor }), prefetchFailures ? 2000 : 200);
    return () => window.clearTimeout(timeout);
  }, [failure, page?.nextCursor, prefetchFailures, request]);

  const unreadItems = items.filter(({ id }) => !readIds?.has(id));
  const visibleItems = unreadOnly ? unreadItems : items;
  const refreshing = request?.cursor === null;

  function refresh() {
    setFailure(undefined);
    setPrefetchFailures(0);
    setRequest({ cursor: null });
  }

  return (
    <div className="bulletins">
      <div className="bulletin-toolbar">
        {failure === "offline" && <NoNetworkNotice />}
        <SyncControls
          lastUpdatedAt={lastUpdatedAt}
          isRefreshing={refreshing}
          failed={failure !== undefined}
          onRefresh={refresh}
        />
      </div>
      <section className="bulletin-list" aria-label={messages.feature_announcements} onScroll={(event) => {
        if (prefetchFailures < maxPrefetchFailures || !page) return;
        const tailIds = new Set(page.items.slice(-5).map(({ id }) => id));
        const nearEnd = rows.current?.children[visibleItems.findIndex(({ id }) => tailIds.has(id))];
        if (nearEnd && nearEnd.getBoundingClientRect().top < event.currentTarget.getBoundingClientRect().bottom) {
          setPrefetchFailures(0);
        }
      }}>
        <BulletinFilters taxonomy={taxonomy} selection={filters} onChange={setFilters} onRetry={() => {
          setTaxonomy(undefined);
          setTaxonomyAttempt((previous) => previous + 1);
        }} />
        <div className="bulletin-read-controls">
          <label>
            <input
              type="checkbox"
              checked={unreadOnly}
              disabled={readIds === undefined}
              onChange={(event) => setUnreadOnly(event.currentTarget.checked)}
            />
            {messages.bulletin_show_unread_only_action}
          </label>
          <button
            type="button"
            className="bulletin-action"
            disabled={readIds === undefined || unreadItems.length === 0}
            onClick={() => setRead(unreadItems.map(({ id }) => id), true)}
          >
            {messages.bulletin_mark_all_read_action}
          </button>
        </div>
        {!page && refreshing && (
          <div className="bulletin-list-footer">
            <progress aria-label={messages.feature_announcements} />
          </div>
        )}
        {!hasFilters && page?.items.length === 0 && <p>{messages.desktop_bulletins_empty}</p>}
        {hasFilters && page?.nextCursor === null && items.length === 0 && (
          <p role="status">{messages.bulletin_no_match_message}</p>
        )}
        {unreadOnly && page?.nextCursor === null && items.length > 0 && visibleItems.length === 0 && (
          <p>{messages.bulletin_no_unread_title}</p>
        )}
        <ul ref={rows}>
          {visibleItems.map((bulletin) => (
            <BulletinListRow
              key={bulletin.id}
              bulletin={bulletin}
              publisherLabels={publisherLabels}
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
        {failure && (
          <div className="bulletin-list-footer">
            {failure === "failed" && (
              <p role="alert">{messages.bulletin_load_failed_title}</p>
            )}
            <button
              type="button"
              className="bulletin-action"
              onClick={refresh}
            >
              {messages.action_retry}
            </button>
          </div>
        )}
      </section>
      <section className="bulletin-detail" aria-label={selected?.title ?? messages.desktop_bulletins_select_one}>
        {selected
          ? <BulletinDetailPane key={selected.id} selected={selected} publisherLabels={publisherLabels} />
          : <p>{messages.desktop_bulletins_select_one}</p>}
      </section>
    </div>
  );
}
