import { LoginRequired, type SchoolPageProps } from "../../components/LoginRequired";

export function CalendarPage({ studentId, onLogin }: SchoolPageProps) {
  if (studentId) return null;
  return <LoginRequired messageKey="desktop_calendar_sign_in_required_message" onLogin={onLogin} />;
}
