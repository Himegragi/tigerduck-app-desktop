import { LoginRequired, type SchoolPageProps } from "../../components/LoginRequired";

export function TimetablePage({ studentId, onLogin }: SchoolPageProps) {
  if (studentId) return null;
  return <LoginRequired messageKey="class_table_sign_in_required_message" onLogin={onLogin} />;
}
