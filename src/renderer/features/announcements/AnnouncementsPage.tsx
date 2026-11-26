import { useEffect, useState } from "react";
import {
  mergeBulletinPages,
  type BulletinListResult,
  type BulletinPage,
  type BulletinSummary,
} from "../../../shared/bulletins";
import { NoNetworkNotice, SyncControls } from "../../components/SyncControls";
import { useMessages } from "../../localization";
import { BulletinDetailPane } from "./BulletinDetailPane";
import { BulletinMetadata } from "./bulletin-metadata";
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
        {!page && request && <p role="status">{messages.desktop_bulletins_loading}</p>}
        {page?.items.length === 0 && <p>{messages.desktop_bulletins_empty}</p>}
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
        {failure && (
          <div className="bulletin-list-footer">
            {failure.reason === "failed" && (
              <p role="alert">{failure.request.cursor === null
                ? messages.bulletin_load_failed_title
                : messages.desktop_bulletins_load_more_failed}</p>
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
        {!failure && page?.nextCursor != null && (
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
