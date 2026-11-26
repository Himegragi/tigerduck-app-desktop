import { useMessages } from "../../localization";

export function AnnouncementsPage() {
  const messages = useMessages();
  return (
    <div className="empty-state">
      <p>{messages.desktop_bulletins_empty}</p>
    </div>
  );
}
