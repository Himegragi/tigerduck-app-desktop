import { LoginRequired, type SchoolPageProps } from "../../components/LoginRequired";

export function CalendarPage({ studentId, onLogin }: SchoolPageProps) {
  if (studentId) return null;
  return <LoginRequired feature="行事曆" onLogin={onLogin} />;
}
