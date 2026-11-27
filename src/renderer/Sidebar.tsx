import { CircleEllipsis, Settings, type LucideIcon } from "lucide-react";
import type { TranslationKey } from "../shared/localization.mjs";
import { featureById, type FeatureId } from "./feature-registry";
import { useMessages } from "./localization";
import "./sidebar.css";

/** What the main window shows: a pinned feature, the More page, or (until it moves out) the settings page. */
export type SidebarSelection = { kind: "feature"; id: FeatureId } | { kind: "more"; opened?: FeatureId } | { kind: "settings" };

interface SidebarProps {
  pinned: readonly FeatureId[];
  selection: SidebarSelection;
  onSelect: (selection: SidebarSelection) => void;
  onOpenSettings: () => void;
}

// Follows MacRootView: pinned features, then More in its own section, then Settings below a divider.
export function Sidebar({ pinned, selection, onSelect, onOpenSettings }: SidebarProps) {
  const messages = useMessages();

  function item(key: string, label: TranslationKey, Icon: LucideIcon, current: boolean, onClick: () => void) {
    return (
      <button key={key} type="button" aria-current={current ? "page" : undefined} onClick={onClick}>
        <Icon size={19} aria-hidden="true" />
        {messages[label]}
      </button>
    );
  }

  return (
    <aside className="sidebar">
      <div className="app-name">{messages.app_name}</div>
      <nav aria-label={messages.app_name}>
        <div className="sidebar-section">
          {pinned.map((id) => {
            const { label, Icon } = featureById(id);
            const current = selection.kind === "feature" && selection.id === id;
            return item(id, label, Icon, current, () => onSelect({ kind: "feature", id }));
          })}
        </div>
        <div className="sidebar-section">
          {/* Choosing More again keeps a feature opened inside it, as the Mac sidebar does. */}
          {item("more", "feature_more", CircleEllipsis, selection.kind === "more", () => {
            if (selection.kind !== "more") onSelect({ kind: "more" });
          })}
        </div>
        <div className="sidebar-footer">
          {item("settings", "feature_settings", Settings, selection.kind === "settings", onOpenSettings)}
        </div>
      </nav>
    </aside>
  );
}
