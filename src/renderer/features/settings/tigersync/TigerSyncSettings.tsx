import { useEffect, useState } from "react";
import type { TigerSyncConflict, TigerSyncPreferences, TigerSyncSwitch } from "../../../../shared/tigersync";
import { useMessages } from "../../../localization";
import type { SettingsSectionProps } from "../settings-tabs";
import { TigerSyncEssentials } from "./TigerSyncEssentials";
import { TigerSyncLinks } from "./TigerSyncLinks";
import "./tigersync-settings.css";

/**
 * The TigerSync tab, in Mac's order. The essential row and the links belong to no account; the
 * sync switches belong to the signed-in student and are shown only while signed in.
 */
export function TigerSyncSettings({ studentId }: SettingsSectionProps) {
  const messages = useMessages();
  return (
    <section className="tigersync-settings" aria-labelledby="tigersync-title">
      <h2 id="tigersync-title">{messages.cloud_sync_title}</h2>
      <TigerSyncEssentials />
      {studentId && <TigerSyncSwitches key={studentId} />}
      <TigerSyncLinks />
    </section>
  );
}

function TigerSyncSwitches() {
  const messages = useMessages();
  const [preferences, setPreferences] = useState<TigerSyncPreferences>();
  const [conflict, setConflict] = useState<TigerSyncConflict>();
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    const loadConflict = () => {
      void window.tigerDuck.getTigerSyncConflict().then((value) => {
        if (active) setConflict(value);
      }).catch(() => {});
    };
    const unsubscribeCourses = window.tigerDuck.onCoursesSynced(loadConflict);
    const unsubscribeMarks = window.tigerDuck.onAssignmentMarksSynced(loadConflict);
    loadConflict();
    void window.tigerDuck.getTigerSyncPreferences().then((value) => {
      if (active) setPreferences(value);
    }, () => { if (active) setFailed(true); });
    return () => { active = false; unsubscribeCourses(); unsubscribeMarks(); };
  }, []);

  async function change(patch: Partial<TigerSyncPreferences>) {
    setSaving(true);
    setFailed(false);
    try {
      setPreferences(await window.tigerDuck.setTigerSyncPreferences(patch));
      setConflict(await window.tigerDuck.getTigerSyncConflict());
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

  async function answer(keepLocal: boolean) {
    setSaving(true);
    setFailed(false);
    try {
      await window.tigerDuck.resolveTigerSyncConflict(keepLocal);
      setConflict(undefined);
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }

  const courseCounts = conflict?.categories.includes("sync_courses")
    ? rosterConflictLine(conflict, messages)
    : undefined;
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
      {preferences?.cloud_sync_enabled && conflict && (
        <section className="tigersync-conflict" role="alert" aria-labelledby="tigersync-conflict">
          <h3 id="tigersync-conflict">{messages.sync_conflict_title}</h3>
          <p>{conflict.categories.includes("sync_assignments")
            ? messages.sync_conflict_message : messages.sync_conflict_reenable_message}</p>
          <ul>
            {courseCounts && <li>{courseCounts}</li>}
            {conflict.categories.includes("sync_course_colors") && <li>{messages.sync_conflict_reenable_colors_differ}</li>}
            {conflict.categories.includes("sync_course_names") && <li>{messages.sync_conflict_reenable_names_differ}</li>}
            {conflict.categories.includes("sync_assignments") && <li>{messages.sync_conflict_reenable_assignments_differ}</li>}
          </ul>
          <button className="school-button" type="button" disabled={saving} onClick={() => void answer(false)}>
            {messages.sync_conflict_use_server}
          </button>{" "}
          <button className="school-button" type="button" disabled={saving} onClick={() => void answer(true)}>
            {messages.sync_conflict_use_local}
          </button>
        </section>
      )}
    </>
  );
}

function rosterConflictLine(conflict: TigerSyncConflict, messages: ReturnType<typeof useMessages>) {
  const { localOnlyCourses, serverOnlyCourses } = conflict;
  const local = String(localOnlyCourses);
  const remote = String(serverOnlyCourses);
  if (!serverOnlyCourses) return messages.sync_conflict_reenable_courses_local_only.replace("%1$s", local);
  if (!localOnlyCourses) return messages.sync_conflict_reenable_courses_server_only.replace("%1$s", remote);
  return messages.sync_conflict_reenable_courses.replace("%1$s", local).replace("%2$s", remote);
}
