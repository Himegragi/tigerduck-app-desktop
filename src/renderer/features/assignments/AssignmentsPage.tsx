import { LoginRequired, type SchoolPageProps } from "../../components/LoginRequired";

export function AssignmentsPage({ studentId, onLogin }: SchoolPageProps) {
  if (studentId) return null;
  return <LoginRequired messageKey="home_assignments_sign_in_required_message" onLogin={onLogin} />;
}
