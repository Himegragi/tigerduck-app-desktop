import { RefreshCw } from "lucide-react";
import { useEffect, useId, useState } from "react";
import type { Messages } from "../../shared/localization.mjs";
import { useLocalization } from "../localization";
import "./sync-controls.css";

interface SyncControlsProps {
  lastUpdatedAt?: string;
  isRefreshing: boolean;
  failed: boolean;
  onRefresh: () => void;
}

function relativeAge(messages: Messages, locale: string, lastUpdatedAt: string | undefined, now: number) {
  if (!lastUpdatedAt) return messages.sync_status_never_updated;
  const minutes = Math.floor((now - Date.parse(lastUpdatedAt)) / 60_000);
  if (minutes < 1) return messages.sync_status_just_now;

  const number = new Intl.NumberFormat(locale);
  if (minutes < 60) {
    return messages.sync_status_minutes_ago_short.replace(/%(?:1\$)?d/, number.format(minutes));
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return messages.sync_status_hours_ago_short.replace(/%(?:1\$)?d/, number.format(hours));
  }
  return messages.sync_status_days_ago_short.replace(/%(?:1\$)?d/, number.format(Math.floor(hours / 24)));
}

export function SyncControls({ lastUpdatedAt, isRefreshing, failed, onRefresh }: SyncControlsProps) {
  const { messages, locale } = useLocalization();
  const popover = useId();
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    if (!open) return;
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [open]);

  const state = isRefreshing ? "syncing" : failed ? "failed" : lastUpdatedAt ? "ok" : "unknown";
  const status = {
    syncing: messages.sync_status_syncing,
    failed: messages.sync_status_failed,
    ok: messages.sync_status_ok,
    unknown: messages.bulletin_push_status_unknown,
  }[state];

  return (
    <div className="sync-controls">
      <button
        type="button"
        popoverTarget={popover}
        aria-label={messages.sync_status_title}
        aria-description={status}
        title={messages.sync_status_title}
      >
        <span className="sync-indicator" data-state={state} />
      </button>
      <div
        id={popover}
        popover="auto"
        className="sync-popover"
        onToggle={(event) => {
          setOpen(event.newState === "open");
          setNow(Date.now());
        }}
      >
        <p>{status}</p>
        <dl>
          <dt>{messages.sync_status_last_updated}</dt>
          <dd>{relativeAge(messages, locale, lastUpdatedAt, now)}</dd>
        </dl>
      </div>
      <button
        type="button"
        aria-label={messages.desktop_action_refresh}
        title={messages.desktop_action_refresh}
        disabled={isRefreshing}
        onClick={onRefresh}
      >
        <RefreshCw size={16} aria-hidden="true" />
      </button>
    </div>
  );
}

export function NoNetworkNotice() {
  const { messages } = useLocalization();
  return <p className="sync-no-network" role="alert">{messages.error_network_unavailable}</p>;
}
