import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useMessages } from "../../localization";
import { useSchoolAccount } from "../../school-account";
import { SchoolLoginScreen } from "../school-login/SchoolLoginScreen";
import { settingsTabs } from "./settings-tabs";
import "./settings-window.css";

/** The settings window: Mac-style tabs along the top, the selected tab's sections below. */
export function SettingsWindow() {
  const messages = useMessages();
  const [selectedId, setSelectedId] = useState(settingsTabs[0].id);
  const [studentId, setStudentId] = useState<string | null>();
  const [loginOpen, setLoginOpen] = useState(false);
  const tabButtons = useRef(new Map<string, HTMLButtonElement>());
  const selected = settingsTabs.find(({ id }) => id === selectedId) ?? settingsTabs[0];
  const title = messages[selected.label];

  useSchoolAccount((update) => {
    setStudentId(update.studentId);
    if (update.kind === "signed-in") setLoginOpen(false);
  });
  // Like the Mac settings window, the window is titled after the selected tab.
  useEffect(() => {
    document.title = title;
  }, [title]);

  function moveSelection(event: KeyboardEvent) {
    const index = settingsTabs.indexOf(selected);
    const next = {
      ArrowLeft: index - 1,
      ArrowRight: index + 1,
      Home: 0,
      End: settingsTabs.length - 1,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    const tab = settingsTabs[(next + settingsTabs.length) % settingsTabs.length];
    setSelectedId(tab.id);
    tabButtons.current.get(tab.id)?.focus();
  }

  // Like the Mac sign-in sheet, the sign-in screen covers the settings window until the student
  // signs in (in any window) or goes back.
  return (
    <>
      <div className="settings-window" hidden={loginOpen}>
        <div className="settings-tabs" role="tablist" aria-label={messages.feature_settings} onKeyDown={moveSelection}>
          {settingsTabs.map(({ id, label, Icon }) => (
            <button
              key={id}
              ref={(button) => {
                if (button) tabButtons.current.set(id, button);
                else tabButtons.current.delete(id);
              }}
              id={`settings-tab-${id}`}
              type="button"
              role="tab"
              aria-selected={id === selected.id}
              aria-controls="settings-panel"
              tabIndex={id === selected.id ? 0 : -1}
              onClick={() => setSelectedId(id)}
            >
              <Icon size={22} aria-hidden="true" />
              {messages[label]}
            </button>
          ))}
        </div>
        <div className="settings-panel" id="settings-panel" role="tabpanel" aria-labelledby={`settings-tab-${selected.id}`}>
          {selected.sections.map((Section, index) => (
            <Section key={index} studentId={studentId} onLogin={() => setLoginOpen(true)} />
          ))}
        </div>
      </div>
      {loginOpen && (
        <SchoolLoginScreen initialStudentId={studentId ?? undefined} onBack={() => setLoginOpen(false)} />
      )}
    </>
  );
}
