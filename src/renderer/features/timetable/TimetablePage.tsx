import { LoginRequired, type SchoolPageProps } from "../../components/LoginRequired";

export function TimetablePage({ studentId, onLogin }: SchoolPageProps) {
  if (studentId) return null;
  return <LoginRequired feature="課表" onLogin={onLogin} />;
}
