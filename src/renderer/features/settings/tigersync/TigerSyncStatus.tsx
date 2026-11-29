import { CircleCheck, TriangleAlert } from "lucide-react";
import { useEffect, useId, useState, type ReactNode } from "react";
import type { SyncStatus } from "../../../../shared/sync-status";
import { useMessages } from "../../../localization";

// Mac refreshes the section every 2 seconds while the tab is on screen.
const refreshInterval = 2_000;

/**
 * Mac's "TigerSync status" section (MacTigerSyncSettingsView.swift): device registration, a failed
 * automatic sign-in with a way to sign in again, or else the last registration error, and the device
 * ID. Like Mac it is shown whether or not TigerSync is on, and stays empty until the first snapshot.
 */
export function TigerSyncStatus({ onLogin }: { onLogin: () => void }) {
  const messages = useMessages();
  const headingId = useId();
  const [status, setStatus] = useState<SyncStatus>();

  useEffect(() => {
    let active = true;
    const refresh = () => {
      void window.tigerDuck.getSyncStatus().then((value) => {
        if (active) setStatus(value);
      }, () => {});
    };
    refresh();
    const timer = setInterval(refresh, refreshInterval);
    const unsubscribe = window.tigerDuck.onSyncStatusChanged((value) => {
      if (active) setStatus(value);
    });
    return () => {
      active = false;
      clearInterval(timer);
      unsubscribe();
    };
  }, []);

  const device = status?.device;
  // Mac's registration error reads "register: " and the error's description, which is
  // "Auto sign-in failed" when no TigerDuck session was found.
  const error = device?.signInFailed ? `register: ${messages.common_auto_sign_in_failed}` : device?.error;
  return (
    <section className="tigersync-status" aria-labelledby={headingId}>
      <h3 id={headingId}>{messages.sync_status_nav_label}</h3>
      {device && (
        <div className="tigersync-status-rows">
          <StatusRow label={messages.push_server_status_device_registration}>
            <span className={device.registered ? "tigersync-status-ok" : "tigersync-status-pending"}>
              {device.registered ? <CircleCheck size={16} aria-hidden="true" /> : <TriangleAlert size={16} aria-hidden="true" />}
            </span>
            {device.registered ? messages.push_server_status_done : messages.push_server_pending_incomplete}
          </StatusRow>
          {device.asksToSignInAgain ? (
            <StatusRow label={messages.common_auto_sign_in_failed}>
              <button type="button" onClick={onLogin}>{messages.action_sign_in_again}</button>
            </StatusRow>
          ) : error && (
            <StatusRow label={messages.push_server_latest_error}>
              <span className="tigersync-status-error">{error}</span>
            </StatusRow>
          )}
          <StatusRow label={messages.cloud_sync_device_id}>
            <span className="tigersync-status-device-id">{device.deviceId}</span>
          </StatusRow>
        </div>
      )}
    </section>
  );
}

/** Mac's LabeledContent: the label on the leading side, the value on the trailing side. */
function StatusRow({ label, children }: { label: string; children: ReactNode }) {
  const labelId = useId();
  return (
    <div className="tigersync-status-row" role="group" aria-labelledby={labelId}>
      <span id={labelId}>{label}</span>
      <span className="tigersync-status-value">{children}</span>
    </div>
  );
}
