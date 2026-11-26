import { CalendarDays, ClipboardList, Megaphone, Settings, Table2 } from "lucide-react";
import { useEffect, useState } from "react";
import { AnnouncementsPage } from "./features/announcements/AnnouncementsPage";
import { AssignmentsPage } from "./features/assignments/AssignmentsPage";
import { CalendarPage } from "./features/calendar/CalendarPage";
import { SchoolLoginDialog } from "./features/school-login/SchoolLoginDialog";
import { SettingsPage } from "./features/settings/SettingsPage";
import { TimetablePage } from "./features/timetable/TimetablePage";

const pages = [
  { id: "timetable", label: "課表", Icon: Table2, Page: TimetablePage },
  { id: "assignments", label: "作業", Icon: ClipboardList, Page: AssignmentsPage },
  { id: "calendar", label: "行事曆", Icon: CalendarDays, Page: CalendarPage },
  { id: "announcements", label: "公告", Icon: Megaphone, Page: AnnouncementsPage },
  { id: "settings", label: "設定", Icon: Settings, Page: SettingsPage },
] as const;

export function App() {
  const [page, setPage] = useState<(typeof pages)[number]>(pages[0]);
  const [studentId, setStudentId] = useState<string | null>(null);
  const [loginOpen, setLoginOpen] = useState(false);
  const { Page } = page;

  useEffect(() => {
    void window.tigerDuck.getSchoolStudentId().then((id) => {
      if (id) setStudentId(id);
    }, () => {});
  }, []);

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="app-name">TigerDuck</div>
        <nav aria-label="主要導覽">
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
                {label}
              </button>
            );
          })}
        </nav>
      </aside>
      <main aria-labelledby="page-title">
        <header className="page-header">
          <h1 id="page-title">{page.label}</h1>
          {studentId && <span className="school-login-status" role="status">已登入 {studentId}</span>}
        </header>
        <Page studentId={studentId} onLogin={() => setLoginOpen(true)} />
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
