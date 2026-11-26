import { LoginRequired, type SchoolPageProps } from "../../components/LoginRequired";

export function AssignmentsPage({ studentId, onLogin }: SchoolPageProps) {
  if (studentId) return null;
  return <LoginRequired feature="作業" onLogin={onLogin} />;
}
