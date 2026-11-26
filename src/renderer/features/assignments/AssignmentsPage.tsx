import { LoginRequired } from "../../components/LoginRequired";

export function AssignmentsPage() {
  return <LoginRequired messageKey="home_assignments_sign_in_required_message" />;
}
