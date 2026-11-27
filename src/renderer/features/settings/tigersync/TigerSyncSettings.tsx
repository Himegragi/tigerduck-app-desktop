import { useEffect, useState } from "react";
import type { TigerSyncPreferences, TigerSyncSwitch } from "../../../../shared/tigersync";
import { useMessages } from "../../../localization";
import type { SettingsSectionProps } from "../settings-tabs";
import { ReenableConflictAlert } from "./ReenableConflictAlert";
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

  useEffect(() => {
    let active = true;
    void window.tigerDuck.getTigerSyncPreferences().then((value) => {
      if (active) setPreferences(value);
    }, () => { if (active) setFailed(true); });
    return () => { active = false; };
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

  return (
    <>
      {failed && <p role="alert">{messages.sync_status_failed}</p>}
      {preferences && (
        <>
          {control("cloud_sync_enabled", messages.sync_courses_toggle)}
          <p>{messages.sync_courses_footer}</p>
          {preferences.cloud_sync_enabled && (
            <>
              <label>
                <input type="checkbox" role="switch" checked={syncedContent ?? false} disabled={saving}
                  onChange={(event) => {
                    const checked = event.target.checked;
                    void change({ sync_courses: checked, sync_course_names: checked, sync_course_colors: checked });
                  }} />
                {messages.sync_content_nav_label}
              </label>
              {syncedContent && (
                <fieldset disabled={saving}>
                  <legend>{messages.cloud_sync_class_table}</legend>
                  <label>
                    <input type="checkbox" role="switch" checked={preferences.sync_courses}
                      onChange={(event) => {
                        const checked = event.target.checked;
                        void change({ sync_courses: checked, sync_course_colors: checked });
                      }} />
                    {messages.sync_content_class_table_all}
                  </label>
                  {control("sync_course_colors", messages.cloud_sync_course_colours, !preferences.sync_courses)}
                  {/* Like Mac, course names sync on their own, so this switch never waits for All courses. */}
                  {control("sync_course_names", messages.cloud_sync_custom_course_names)}
                </fieldset>
              )}
              {control("sync_assignments", messages.cloud_sync_assignments)}
            </>
          )}
        </>
      )}
      <ReenableConflictAlert />
    </>
  );
}
