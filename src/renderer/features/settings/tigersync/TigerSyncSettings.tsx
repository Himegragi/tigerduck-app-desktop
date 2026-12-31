import { useEffect, useRef, useState } from "react";
import type { SyncOffSwitch, TigerSyncPreferences } from "../../../../shared/tigersync";
import { formatMessage, useMessages } from "../../../localization";
import type { SettingsSectionProps } from "../settings-tabs";
import { ReenableConflictAlert } from "./ReenableConflictAlert";
import { SyncOffAlert, SyncOffFailedAlert } from "./SyncOffAlert";
import { TigerSyncEssentials } from "./TigerSyncEssentials";
import { TigerSyncLinks } from "./TigerSyncLinks";
import { TigerSyncStatus } from "./TigerSyncStatus";
import "./tigersync-settings.css";

/**
 * The TigerSync tab, in Mac's order. The essential row, the status and the links belong to no account;
 * the sync switches belong to the signed-in student and are shown only while signed in.
 */
export function TigerSyncSettings({ studentId, onLogin }: SettingsSectionProps) {
  const messages = useMessages();
  return (
    <section className="tigersync-settings" aria-labelledby="tigersync-title">
      <h2 id="tigersync-title">{messages.cloud_sync_title}</h2>
      <TigerSyncEssentials />
      {studentId && <TigerSyncSwitches key={studentId} />}
      <TigerSyncStatus onLogin={onLogin} />
      <TigerSyncLinks />
    </section>
  );
}

function TigerSyncSwitches() {
  const messages = useMessages();
  const [preferences, setPreferences] = useState<TigerSyncPreferences>();
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  // #218, after Mac's SyncOffQuestion: the switch whose turn-off is being read shows off while
  // the backend's answer is read; turning it back on cancels the read. Only the last sharing
  // device (or one the backend did not answer for) is asked; everyone else turns off at once
  // once the backend took it, and a failure leaves the real setting on.
  const [reading, setReading] = useState<SyncOffSwitch>();
  const [asked, setAsked] = useState<SyncOffSwitch>();
  const [sendingOff, setSendingOff] = useState(false);
  const [failedOff, setFailedOff] = useState(false);
  const reads = useRef(0);

  useEffect(() => {
    let active = true;
    void window.tigerDuck.getTigerSyncPreferences().then((value) => {
      if (active) setPreferences(value);
    }, () => { if (active) setFailed(true); });
    return () => { active = false; reads.current++; };
  }, []);

  async function change(patch: Partial<TigerSyncPreferences>) {
    setSaving(true);
    setFailed(false);
    try {
      setPreferences(await window.tigerDuck.setTigerSyncPreferences(patch));
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }

  async function confirmOff(which: SyncOffSwitch) {
    setSendingOff(true);
    setFailedOff(false);
    try {
      setPreferences(await window.tigerDuck.confirmTigerSyncOff(which));
    } catch {
      setFailedOff(true);
    } finally {
      setSendingOff(false);
    }
  }

  async function turnOff(which: SyncOffSwitch, patch: Partial<TigerSyncPreferences>) {
    if (saving || sendingOff || asked || reading) return;
    const people = await window.tigerDuck.getImportedTimetables().catch(() => undefined);
    // The local list could not be read, so whether pen pals exist is unknown: ask rather
    // than pause sharing silently (Mac's SyncOffQuestion asks when it cannot tell).
    if (people === undefined) {
      setAsked(which);
      return;
    }
    if (!people.some((person) => person.penPal)) {
      void change(patch);
      return;
    }
    const started = ++reads.current;
    setReading(which);
    const isLast = await window.tigerDuck.penPalLastSharingDevice().catch(() => null);
    if (started !== reads.current) return;
    setReading(undefined);
    if (isLast === false) void confirmOff(which);
    else setAsked(which);
  }

  function cancelRead(which: SyncOffSwitch) {
    if (reading !== which) return false;
    reads.current++;
    setReading(undefined);
    return true;
  }

  const busy = saving || sendingOff;

  return (
    <>
      {failed && <p role="alert">{messages.sync_status_failed}</p>}
      {preferences && (
        <>
          <label>
            <input type="checkbox" role="switch"
              checked={reading === "tigerSync" ? false : preferences.cloud_sync_enabled}
              disabled={busy || (reading !== undefined && reading !== "tigerSync")}
              onChange={(event) => {
                if (event.target.checked) {
                  if (!cancelRead("tigerSync")) void change({ cloud_sync_enabled: true });
                } else void turnOff("tigerSync", { cloud_sync_enabled: false });
              }} />
            {messages.sync_courses_toggle}
          </label>
          <p>{messages.sync_courses_footer}</p>
          {preferences.cloud_sync_enabled && (
            <fieldset disabled={busy}>
              <legend>{messages.sync_content_nav_label}</legend>
              <label>
                <input type="checkbox" role="switch"
                  checked={reading === "courses" ? false : preferences.sync_courses}
                  disabled={reading !== undefined && reading !== "courses"}
                  onChange={(event) => {
                    if (event.target.checked) {
                      if (!cancelRead("courses")) void change({ sync_courses: true });
                    } else void turnOff("courses", { sync_courses: false });
                  }} />
                {messages.cloud_sync_class_table}
              </label>
              {preferences.sync_courses && (
                <label>
                  <input type="checkbox" role="switch" checked={preferences.sync_assignments}
                    disabled={reading !== undefined}
                    onChange={(event) => void change({ sync_assignments: event.target.checked })} />
                  {messages.cloud_sync_assignments}
                </label>
              )}
            </fieldset>
          )}
        </>
      )}
      {asked && (
        <SyncOffAlert
          title={formatMessage(messages.sync_off_pen_pals_title,
            asked === "tigerSync" ? messages.sync_courses_toggle : messages.cloud_sync_class_table)}
          message={messages.desktop_sync_off_pen_pals_message}
          onTurnOff={() => { const which = asked; setAsked(undefined); void confirmOff(which); }}
          onCancel={() => setAsked(undefined)} />
      )}
      {failedOff && <SyncOffFailedAlert onConfirm={() => setFailedOff(false)} />}
      <ReenableConflictAlert />
    </>
  );
}
