import { LoginRequired } from "../../components/LoginRequired";

export function TimetablePage() {
  return <LoginRequired messageKey="class_table_sign_in_required_message" />;
}
