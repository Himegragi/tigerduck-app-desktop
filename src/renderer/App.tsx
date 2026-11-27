import { CalendarDays, ClipboardList, House, Megaphone, Settings, Table2 } from "lucide-react";
import { useEffect, useState } from "react";
import type { BackendSignInError, SchoolLoginSuccess } from "../shared/desktop-api";
import type { TranslationKey } from "../shared/localization.mjs";
import { AnnouncementsPage } from "./features/announcements/AnnouncementsPage";
import { AssignmentsPage, type AssignmentFilter } from "./features/assignments/AssignmentsPage";
import { CalendarPage } from "./features/calendar/CalendarPage";
import { HomePage } from "./features/home/HomePage";
import { SchoolLoginScreen } from "./features/school-login/SchoolLoginScreen";
import { SettingsPage } from "./features/settings/SettingsPage";
import { TimetablePage } from "./features/timetable/TimetablePage";
import { useMessages } from "./localization";
import { syncTigerSyncOnReturn, useWindowReturn } from "./window-return";

const announcementsPage = { id: "announcements", label: "feature_announcements", Icon: Megaphone, Page: AnnouncementsPage } as const;
const assignmentsPage = { id: "assignments", label: "home_section_upcoming_assignments", Icon: ClipboardList, Page: AssignmentsPage } as const;

const pages = [
  { id: "home", label: "feature_home", Icon: House, Page: HomePage },
  { id: "timetable", label: "feature_class_table", Icon: Table2, Page: TimetablePage },
  assignmentsPage,
  { id: "calendar", label: "feature_calendar", Icon: CalendarDays, Page: CalendarPage },
  announcementsPage,
  { id: "settings", label: "feature_settings", Icon: Settings, Page: SettingsPage },
] as const;

const backendErrorKeys: Record<BackendSignInError, TranslationKey> = {
  "backend-unavailable": "error_sign_in_failed",
  "moodle-unreachable": "error_moodle_site_maintenance",
  "moodle-verification-failed": "error_moodle_invalid_token",
};

export function App() {
  const messages = useMessages();
  const [page, setPage] = useState<(typeof pages)[number]>(pages[0]);
  const [initialAssignmentId, setInitialAssignmentId] = useState<number>();
  const [assignmentFilter, setAssignmentFilter] = useState<AssignmentFilter>("incomplete");
  const [studentId, setStudentId] = useState<string | null>();
  const [didSkipLogin, setDidSkipLogin] = useState(false);
  const [loginOpen, setLoginOpen] = useState(false);
  const [schoolLogin, setSchoolLogin] = useState<SchoolLoginSuccess>();
  const [schoolLoginRevision, setSchoolLoginRevision] = useState(0);
  const backendError = schoolLogin?.backendError;
  useWindowReturn(syncTigerSyncOnReturn);
  const { Page } = page;
  useEffect(() => {
    void window.tigerDuck.getSchoolStudentId().then(setStudentId, () => setStudentId(null));
  }, []);

  function signIn(result: SchoolLoginSuccess) {
    setStudentId(result.studentId);
    setSchoolLogin(result);
    setSchoolLoginRevision((revision) => revision + 1);
    setLoginOpen(false);
  }

  if (studentId === undefined) return null;

  if (studentId === null && !didSkipLogin) {
    return (
      <SchoolLoginScreen
        onSignedIn={signIn}
        onSkip={() => {
          setPage(announcementsPage);
          setDidSkipLogin(true);
        }}
      />
    );
  }

  const pageProps = {
    studentId,
    onLogin: () => setLoginOpen(true),
    onSignedOut: () => {
      setStudentId(null);
      setSchoolLogin(undefined);
      setPage(pages[0]);
      setInitialAssignmentId(undefined);
      setLoginOpen(false);
      setDidSkipLogin(false);
    },
    initialAssignmentId,
    assignmentFilter,
    onAssignmentFilterChange: setAssignmentFilter,
    onOpenAssignment: (id: number) => {
      setInitialAssignmentId(id);
      setPage(assignmentsPage);
    },
  };

  // The page stays mounted behind the sign-in screen so Back returns to it unchanged.
  return (
    <>
      <div className="app-shell" hidden={loginOpen}>
        <aside className="sidebar">
          <div className="app-name">{messages.app_name}</div>
          <nav aria-label={messages.app_name}>
            {pages.map((item) => {
              const { id, label, Icon } = item;
              return (
                <button
                  key={id}
                  type="button"
                  aria-current={page.id === id ? "page" : undefined}
                  onClick={() => {
                    setInitialAssignmentId(undefined);
                    setPage(item);
                    // Until account and TigerSync move into the settings window, the main window keeps
                    // their first-version page and the sidebar entry opens both.
                    if (id === "settings") void window.tigerDuck.openSettingsWindow().catch(() => {});
                  }}
                >
                  <Icon size={19} aria-hidden="true" />
                  {messages[label]}
                </button>
              );
            })}
          </nav>
        </aside>
        <main aria-labelledby="page-title">
          <header className="page-header">
            <h1 id="page-title">{messages[page.label]}</h1>
            {studentId && (
              <span className="school-login-status" role="status">
                {messages.desktop_settings_signed_in_ntust}
              </span>
            )}
          </header>
          {schoolLogin?.passwordSaved === false && (
            <p className="school-login-status" aria-live="polite">{messages.desktop_school_password_not_saved}</p>
          )}
          {studentId && backendError && (
            <p className="school-login-error" role="alert">{messages[backendErrorKeys[backendError]]}</p>
          )}
          <Page key={schoolLoginRevision} {...pageProps} />
        </main>
      </div>
      {loginOpen && (
        <SchoolLoginScreen
          initialStudentId={studentId ?? undefined}
          onBack={() => setLoginOpen(false)}
          onSignedIn={signIn}
        />
      )}
    </>
  );
}
