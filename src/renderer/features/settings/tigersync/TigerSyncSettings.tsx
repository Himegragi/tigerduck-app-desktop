import { useEffect, useRef, useState } from "react";
import type { SyncOffSwitch, TigerSyncPreferences, TigerSyncSwitch } from "../../../../shared/tigersync";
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

  const offPatch = (which: SyncOffSwitch): Partial<TigerSyncPreferences> => which === "tigerSync"
    ? { cloud_sync_enabled: false }
    : which === "courses"
      ? { sync_courses: false, sync_course_colors: false }
      : { sync_courses: false, sync_course_names: false, sync_course_colors: false };

  const offName = (which: SyncOffSwitch) => which === "tigerSync"
    ? messages.sync_courses_toggle
    : which === "courses"
      ? messages.sync_content_class_table_all
      : messages.sync_content_nav_label;

  function control(key: TigerSyncSwitch, label: string, disabled = false) {
    return (
      <label>
        <input type="checkbox" role="switch" checked={preferences?.[key] ?? false}
          disabled={saving || disabled}
          onChange={(event) => void change({ [key]: event.target.checked })} />
        {label}
      </label>
    );
  }

  const syncedContent = preferences && (
    preferences.sync_courses || preferences.sync_course_colors || preferences.sync_course_names
  );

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
                } else void turnOff("tigerSync", offPatch("tigerSync"));
              }} />
            {messages.sync_courses_toggle}
          </label>
          <p>{messages.sync_courses_footer}</p>
          {preferences.cloud_sync_enabled && (
            <>
              <label>
                <input type="checkbox" role="switch"
                  checked={reading === "syncedContent" ? false : (syncedContent ?? false)}
                  disabled={busy || (reading !== undefined && reading !== "syncedContent")}
                  onChange={(event) => {
                    const checked = event.target.checked;
                    if (checked) {
                      if (!cancelRead("syncedContent")) {
                        void change({ sync_courses: true, sync_course_names: true, sync_course_colors: true });
                      }
                    } else void turnOff("syncedContent", offPatch("syncedContent"));
                  }} />
                {messages.sync_content_nav_label}
              </label>
              {syncedContent && (
                <fieldset disabled={busy}>
                  <legend>{messages.cloud_sync_class_table}</legend>
                  <label>
                    <input type="checkbox" role="switch"
                      checked={reading === "courses" ? false : preferences.sync_courses}
                      disabled={reading !== undefined && reading !== "courses"}
                      onChange={(event) => {
                        const checked = event.target.checked;
                        if (checked) {
                          if (!cancelRead("courses")) {
                            void change({ sync_courses: true, sync_course_colors: true });
                          }
                        } else void turnOff("courses", offPatch("courses"));
                      }} />
                    {messages.sync_content_class_table_all}
                  </label>
                  {control("sync_course_colors", messages.cloud_sync_course_colours, !preferences.sync_courses)}
                  {/* Like Mac, course names sync on their own, so this switch never waits for All courses. */}
                  {control("sync_course_names", messages.cloud_sync_custom_course_names)}
                </fieldset>
              )}
              {preferences.sync_courses && (
                <div className="tigersync-assignments">
                  {control("sync_assignments", messages.cloud_sync_assignments, busy || !!reading)}
                </div>
              )}
            </>
          )}
        </>
      )}
      {asked && (
        <SyncOffAlert
          title={formatMessage(messages.sync_off_pen_pals_title, offName(asked))}
          message={messages.desktop_sync_off_pen_pals_message}
          onTurnOff={() => { const which = asked; setAsked(undefined); void confirmOff(which); }}
          onCancel={() => setAsked(undefined)} />
      )}
      {failedOff && <SyncOffFailedAlert onConfirm={() => setFailedOff(false)} />}
      <ReenableConflictAlert />
    </>
  );
}
