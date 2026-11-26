import { LockKeyhole } from "lucide-react";

export interface SchoolPageProps {
  studentId: string | null;
  onLogin: () => void;
}

export function LoginRequired({ feature, onLogin }: Pick<SchoolPageProps, "onLogin"> & { feature: string }) {
  return (
    <div className="empty-state">
      <LockKeyhole size={30} aria-hidden="true" />
      <h2>需要登入</h2>
      <p>登入學校帳號即可查看{feature}。</p>
      <button className="school-button primary" type="button" onClick={onLogin}>前往登入</button>
    </div>
  );
}
