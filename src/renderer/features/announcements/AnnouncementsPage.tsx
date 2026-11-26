import { useEffect, useState } from "react";
import { mergeBulletinPages, type BulletinPage, type BulletinSummary } from "../../../shared/bulletins";
import { SyncControls } from "../../components/SyncControls";
import { useMessages } from "../../localization";
import { BulletinDetailPane } from "./BulletinDetailPane";
import { BulletinMetadata } from "./bulletin-metadata";
import "./announcements.css";

interface PageRequest {
  cursor: number | null;
}

export function AnnouncementsPage() {
  const messages = useMessages();
  const [page, setPage] = useState<BulletinPage>();
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string>();
  const [cacheLoaded, setCacheLoaded] = useState(false);
  const [selected, setSelected] = useState<BulletinSummary>();
  const [request, setRequest] = useState<PageRequest | null>({ cursor: null });
  const [failedRequest, setFailedRequest] = useState<PageRequest | null>(null);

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
    void window.tigerDuck.listBulletins(request.cursor).then((result) => {
      if (!active) return;
      setPage((previous) => mergeBulletinPages(request.cursor === null ? undefined : previous, result));
      setLastUpdatedAt(result.lastUpdatedAt);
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
      <div className="bulletin-toolbar">
        <SyncControls
          lastUpdatedAt={lastUpdatedAt}
          isRefreshing={request !== null}
          failed={failedRequest !== null}
          onRefresh={() => {
            setFailedRequest(null);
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
