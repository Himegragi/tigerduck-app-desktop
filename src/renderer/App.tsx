import { CalendarDays, ClipboardList, Megaphone, Settings, Table2 } from "lucide-react";
import { useState } from "react";

const pages = [
  { id: "timetable", label: "課表", Icon: Table2 },
  { id: "assignments", label: "作業", Icon: ClipboardList },
  { id: "calendar", label: "行事曆", Icon: CalendarDays },
  { id: "announcements", label: "公告", Icon: Megaphone },
  { id: "settings", label: "設定", Icon: Settings },
] as const;

export function App() {
  const [page, setPage] = useState<(typeof pages)[number]>(pages[0]);

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="app-name">TigerDuck</div>
        <nav aria-label="主要導覽">
          {pages.map(({ id, label, Icon }, index) => (
            <button
              key={id}
              type="button"
              aria-current={page.id === id ? "page" : undefined}
              onClick={() => setPage(pages[index])}
            >
              <Icon size={19} aria-hidden="true" />
              {label}
            </button>
          ))}
        </nav>
      </aside>
      <main aria-labelledby="page-title">
        <header className="page-header">
          <h1 id="page-title">{page.label}</h1>
        </header>
      </main>
    </div>
  );
}
