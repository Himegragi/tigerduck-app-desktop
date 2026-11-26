import { Mail, MailOpen } from "lucide-react";
import type { BulletinSummary } from "../../../shared/bulletins";
import { BulletinMetadata } from "./bulletin-metadata";

interface BulletinListRowProps {
  bulletin: BulletinSummary;
  selected: boolean;
  isRead: boolean | undefined;
  onOpen: () => void;
  onSetRead: (isRead: boolean) => void;
}

export function BulletinListRow({ bulletin, selected, isRead, onOpen, onSetRead }: BulletinListRowProps) {
  const action = isRead ? "標為未讀" : "標為已讀";
  const Icon = isRead ? Mail : MailOpen;

  return (
    <li className="bulletin-list-item">
      <button
        type="button"
        className="bulletin-row"
        aria-current={selected}
        aria-description={isRead === undefined ? undefined : isRead ? "已讀" : "未讀"}
        data-unread={isRead === false ? "" : undefined}
        onClick={onOpen}
      >
        <strong>{bulletin.title}</strong>
        <BulletinMetadata bulletin={bulletin} />
      </button>
      {isRead !== undefined && (
        <button
          type="button"
          className="bulletin-read-action"
          aria-label={action}
          aria-description={bulletin.title}
          title={action}
          onClick={() => onSetRead(!isRead)}
        >
          <Icon size={18} aria-hidden="true" />
        </button>
      )}
    </li>
  );
}
