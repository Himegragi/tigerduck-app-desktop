import { LoginRequired } from "../../components/LoginRequired";

export function CalendarPage() {
  return <LoginRequired messageKey="desktop_calendar_sign_in_required_message" />;
}
