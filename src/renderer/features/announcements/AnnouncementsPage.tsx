import { LockKeyhole } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  mergeBulletinPages,
  type BulletinListResult,
  type BulletinPage,
  type BulletinSummary,
  type BulletinTaxonomy,
} from "../../../shared/bulletins";
import type { SchoolPageProps } from "../../components/LoginRequired";
import { RefreshButton } from "../../components/RefreshButton";
import { SyncStatusDot } from "../../components/SyncStatusDot";
import { formatMessage, useMessages } from "../../localization";
import { useSyncStatus } from "../../sync-status";
import { BulletinDetailPane } from "./BulletinDetailPane";
import { BulletinFilters, type BulletinFilterSelection } from "./BulletinFilters";
import { BulletinListRow } from "./BulletinListRow";
import { BulletinPaneDivider, useBulletinPaneWidth } from "./BulletinPaneDivider";
import { BulletinSearchField, useBulletinSearch } from "./BulletinSearchField";
import { useBulletinReadState } from "./use-bulletin-read-state";
import "./announcements.css";

interface PageRequest {
  cursor: number | null;
}

type ListFailure = Extract<BulletinListResult, { ok: false }>;
const maxPrefetchFailures = 3;
const visibleTailRetryDelay = 10_000;

export function AnnouncementsPage({ studentId }: SchoolPageProps) {
  return studentId ? <BulletinFeed key={studentId} /> : <SignedOutBulletins />;
}

function SignedOutBulletins() {
  const messages = useMessages();
  const search = useBulletinSearch();
  const paneWidth = useBulletinPaneWidth();
  return (
    <div className="bulletins" style={paneWidth.style}>
      <div className="bulletin-toolbar">
        <div className="sync-toolbar">
          <RefreshButton disabled onRefresh={() => {}} />
        </div>
      </div>
      <section className="bulletin-list" aria-label={messages.feature_announcements}>
        <BulletinSearchField value={search.query} onChange={search.setQuery} />
        <div className="empty-state">
          <LockKeyhole size={30} aria-hidden="true" />
          <h2>{messages.common_not_signed_in}</h2>
          <p>{messages.bulletin_sign_in_required_message}</p>
        </div>
      </section>
      <BulletinPaneDivider listWidth={paneWidth.listWidth} onChange={paneWidth.setListWidth} />
      <section className="bulletin-detail" aria-label={messages.desktop_bulletins_select_one}>
        <p>{messages.desktop_bulletins_select_one}</p>
      </section>
    </div>
  );
}

function BulletinLoadFailure({ failure, retry }: { failure: ListFailure; retry: () => void }) {
  const messages = useMessages();
  const diagnostic = failure.reason === "http"
    ? formatMessage(messages.error_bulletin_http_status_format, String(failure.status), failure.snippet)
    : failure.reason === "decoding"
    ? formatMessage(messages.error_bulletin_decoding_failed_format, messages.error_invalid_server_response)
    : failure.reason === "offline" ? messages.error_network_unavailable
    : failure.reason === "not-signed-in" ? messages.common_auto_sign_in_failed
    : messages.error_bulletin_invalid_response;
  return (
    <div className="empty-state bulletin-load-failure">
      <div role="alert">
        <svg aria-hidden="true" width="26" height="26" viewBox="0 0 24 24" fill="none"
          stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <path d="M2 8a15 15 0 0 1 20 0M5 12a10 10 0 0 1 11-2M8.5 16a5 5 0 0 1 7 0M12 20h.01M20 12v4M20 20h.01" />
        </svg>
        <p>{messages.bulletin_body_load_failed}</p>
        <small>{diagnostic}</small>
      </div>
      <button type="button" className="bulletin-action" onClick={retry}>{messages.action_retry}</button>
    </div>
  );
}

function BulletinFeed() {
  const messages = useMessages();
  const syncStatus = useSyncStatus();
  const [page, setPage] = useState<BulletinPage>();
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string>();
  const [cacheLoaded, setCacheLoaded] = useState(false);
  const [selected, setSelected] = useState<BulletinSummary>();
  const [request, setRequest] = useState<PageRequest | null>({ cursor: null });
  const [failure, setFailure] = useState<ListFailure>();
  const [prefetchFailures, setPrefetchFailures] = useState(0);
  const [filters, setFilters] = useState<BulletinFilterSelection>({ orgs: [], tags: [] });
  const [taxonomy, setTaxonomy] = useState<BulletinTaxonomy | null>();
  const [taxonomyAttempt, setTaxonomyAttempt] = useState(0);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [tailVisible, setTailVisible] = useState(false);
  const list = useRef<HTMLElement>(null);
  const rows = useRef<HTMLUListElement>(null);
  const { readIds, setRead, reload } = useBulletinReadState();
  const search = useBulletinSearch();
  const paneWidth = useBulletinPaneWidth();

  const hasFilters = filters.orgs.length > 0 || filters.tags.length > 0;
  const items = useMemo(() => (page?.items ?? []).filter(({ canonicalOrg, contentTags }) => (
    (filters.orgs.length === 0 || (canonicalOrg !== null && filters.orgs.includes(canonicalOrg))) &&
    (filters.tags.length === 0 || contentTags.some((tag) => filters.tags.includes(tag)))
  )).filter(search.matches), [page, filters, search.matches]);
  const unreadItems = useMemo(() => items.filter(({ id }) => !readIds?.has(id)), [items, readIds]);
  const visibleItems = unreadOnly ? unreadItems : items;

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
        setFailure(result);
      } else {
        console.warn("Unable to prefetch bulletin page", result.reason);
        setPrefetchFailures((previous) => Math.min(maxPrefetchFailures, previous + 1));
      }
      setRequest(null);
    });
    return () => { active = false; };
  }, [cacheLoaded, request]);

  useEffect(() => {
    if (page?.nextCursor == null || !rows.current) {
      setTailVisible(false);
      return;
    }
    const tailIds = new Set(page.items.slice(-5).map(({ id }) => id));
    const children = rows.current.children;
    const visibleRows = new Set<Element>();
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) visibleRows.add(entry.target);
        else visibleRows.delete(entry.target);
      }
      setTailVisible(visibleRows.size > 0);
    }, { root: list.current });
    const tailRows = visibleItems.flatMap(({ id }, index) => tailIds.has(id) ? [children[index]] : []);
    if (tailRows.length === 0) setTailVisible(false);
    for (const row of tailRows) observer.observe(row);
    return () => observer.disconnect();
  }, [page, visibleItems]);

  useEffect(() => {
    if (tailVisible) setPrefetchFailures((previous) => previous === maxPrefetchFailures ? 0 : previous);
  }, [tailVisible]);

  useEffect(() => {
    const cursor = page?.nextCursor;
    const exhausted = prefetchFailures >= maxPrefetchFailures;
    if (request || failure || cursor == null || (exhausted && !tailVisible)) return;
    // A tail already in view may never enter the viewport again, so retry it less often.
    const delay = exhausted ? visibleTailRetryDelay : prefetchFailures ? 2000 : 200;
    const timeout = window.setTimeout(() => setRequest({ cursor }), delay);
    return () => window.clearTimeout(timeout);
  }, [failure, page?.nextCursor, prefetchFailures, request, tailVisible]);

  const refreshing = request?.cursor === null;
  const loadFailure = !page?.items.length && failure;

  function refresh() {
    reload();
    setFailure(undefined);
    setPrefetchFailures(0);
    setRequest({ cursor: null });
  }

  return (
    <div className="bulletins" style={paneWidth.style}>
      <div className="bulletin-toolbar">
        {!loadFailure && failure?.reason === "offline" && (
          <p className="bulletin-offline" role="alert">{messages.error_network_unavailable}</p>
        )}
        {/* Like the Mac app's Announcements: its own dot for the TigerDuck server and its own refresh. */}
        <div className="sync-toolbar">
          <SyncStatusDot status={syncStatus} services={["tigerSync"]} lastSyncedAt={lastUpdatedAt} />
          <RefreshButton disabled={refreshing} onRefresh={refresh} />
        </div>
      </div>
      <section ref={list} className="bulletin-list" aria-label={messages.feature_announcements}>
        <BulletinSearchField value={search.query} onChange={search.setQuery} />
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
        {!loadFailure && !hasFilters && !search.active && page?.items.length === 0 && <p>{messages.desktop_bulletins_empty}</p>}
        {!loadFailure && (hasFilters || search.active) && page?.nextCursor === null && items.length === 0 && (
          <p role="status">
            {search.active ? messages.desktop_bulletins_no_matches : messages.bulletin_no_match_message}
          </p>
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
        {loadFailure ? <BulletinLoadFailure failure={loadFailure} retry={refresh} /> : failure && (
          <div className="bulletin-list-footer">
            {failure.reason !== "offline" && (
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
      <BulletinPaneDivider listWidth={paneWidth.listWidth} onChange={paneWidth.setListWidth} />
      <section className="bulletin-detail" aria-label={selected?.title ?? messages.desktop_bulletins_select_one}>
        {selected
          ? <BulletinDetailPane key={selected.id} selected={selected} publisherLabels={publisherLabels} />
          : <p>{messages.desktop_bulletins_select_one}</p>}
      </section>
    </div>
  );
}
