import { LockKeyhole } from "lucide-react";

export function LoginRequired({ feature }: { feature: string }) {
  return (
    <div className="empty-state">
      <LockKeyhole size={30} aria-hidden="true" />
      <h2>需要登入</h2>
      <p>登入學校帳號即可查看{feature}。</p>
    </div>
  );
}
