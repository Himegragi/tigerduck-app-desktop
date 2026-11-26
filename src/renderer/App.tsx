import { CalendarDays, ClipboardList, Megaphone, Settings, Table2 } from "lucide-react";
import { useEffect, useState } from "react";
import { AnnouncementsPage } from "./features/announcements/AnnouncementsPage";
import { AssignmentsPage } from "./features/assignments/AssignmentsPage";
import { CalendarPage } from "./features/calendar/CalendarPage";
import { SchoolLoginDialog } from "./features/school-login/SchoolLoginDialog";
import { SettingsPage } from "./features/settings/SettingsPage";
import { TimetablePage } from "./features/timetable/TimetablePage";
import { useMessages } from "./localization";

const pages = [
  { id: "timetable", label: "feature_class_table", Icon: Table2, Page: TimetablePage },
  { id: "assignments", label: "home_section_upcoming_assignments", Icon: ClipboardList, Page: AssignmentsPage },
  { id: "calendar", label: "feature_calendar", Icon: CalendarDays, Page: CalendarPage },
  { id: "announcements", label: "feature_announcements", Icon: Megaphone, Page: AnnouncementsPage },
  { id: "settings", label: "feature_settings", Icon: Settings, Page: SettingsPage },
] as const;

export function App() {
  const messages = useMessages();
  const [page, setPage] = useState<(typeof pages)[number]>(pages[0]);
  const [studentId, setStudentId] = useState<string | null>(null);
  const [loginOpen, setLoginOpen] = useState(false);
  const { Page } = page;
  const pageProps = {
    studentId,
    onLogin: () => setLoginOpen(true),
    onSignedOut: () => {
      setStudentId(null);
      setPage(pages[0]);
      setLoginOpen(true);
    },
  };

  useEffect(() => {
    void window.tigerDuck.getSchoolStudentId().then((id) => {
      if (id) setStudentId(id);
    }, () => {});
  }, []);

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="app-name">{messages.app_name}</div>
        <nav aria-label={messages.desktop_navigation_label}>
          {pages.map((item) => {
            const { id, label, Icon } = item;
            return (
              <button
                key={id}
                type="button"
                aria-current={page.id === id ? "page" : undefined}
                onClick={() => setPage(item)}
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
              {messages.desktop_school_signed_in_as.replace("{studentId}", () => studentId)}
            </span>
          )}
        </header>
        <Page {...pageProps} />
      </main>
      {loginOpen && (
        <SchoolLoginDialog
          onClose={() => setLoginOpen(false)}
          onSignedIn={(id) => {
            setStudentId(id);
            setLoginOpen(false);
          }}
        />
      )}
    </div>
  );
}
