import { useEffect, useState } from "react";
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

export function AnnouncementsPage() {
  const messages = useMessages();
  const [page, setPage] = useState<BulletinPage>();
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string>();
  const [cacheLoaded, setCacheLoaded] = useState(false);
  const [selected, setSelected] = useState<BulletinSummary>();
  const [request, setRequest] = useState<PageRequest | null>({ cursor: null });
  const [failure, setFailure] = useState<{ request: PageRequest; reason: ListFailure["reason"] } | null>(null);
  const [filters, setFilters] = useState<BulletinFilterSelection>({ orgs: [], tags: [] });
  const [taxonomy, setTaxonomy] = useState<BulletinTaxonomy | null>();
  const [taxonomyAttempt, setTaxonomyAttempt] = useState(0);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const { readIds, readStateFailed, setRead } = useBulletinReadState();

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
        setLastUpdatedAt(result.lastUpdatedAt);
      } else {
        setFailure({ request, reason: result.reason });
      }
      setRequest(null);
    });
    return () => { active = false; };
  }, [cacheLoaded, request]);

  useEffect(() => {
    const cursor = page?.nextCursor;
    if (request || failure || cursor == null) return;
    const timeout = window.setTimeout(() => setRequest({ cursor }), 200);
    return () => window.clearTimeout(timeout);
  }, [failure, page?.nextCursor, request]);

  const unreadItems = items.filter(({ id }) => !readIds?.has(id));
  const visibleItems = unreadOnly ? unreadItems : items;

  return (
    <div className="bulletins">
      <div className="bulletin-toolbar">
        {failure?.reason === "offline" && <NoNetworkNotice />}
        <SyncControls
          lastUpdatedAt={lastUpdatedAt}
          isRefreshing={request !== null}
          failed={failure !== null}
          onRefresh={() => {
            setFailure(null);
            setRequest({ cursor: null });
          }}
        />
      </div>
      <section className="bulletin-list" aria-label={messages.feature_announcements}>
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
        {readStateFailed && <p role="alert">{messages.sync_status_failed}</p>}
        {!page && request && (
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
        <ul>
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
            {failure.reason === "failed" && (
              <p role="alert">{messages.bulletin_load_failed_title}</p>
            )}
            <button
              type="button"
              className="bulletin-action"
              onClick={() => {
                setFailure(null);
                setRequest(failure.request);
              }}
            >
              {messages.action_retry}
            </button>
          </div>
        )}
        {request?.cursor != null && (
          <div className="bulletin-list-footer">
            <progress aria-label={messages.feature_announcements} />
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
