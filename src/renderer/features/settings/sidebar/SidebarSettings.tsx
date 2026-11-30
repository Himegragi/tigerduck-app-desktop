import { ChevronDown, ChevronUp, CircleMinus, CirclePlus, LayoutGrid, Pin, type LucideIcon } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import type { TranslationKey } from "../../../../shared/localization.mjs";
import { setDeviceSetting, useDeviceSettings } from "../../../device-settings";
import { featureById, features, isFeatureId, pinnedFeatureIds, type FeatureId } from "../../../feature-registry";
import { useMessages } from "../../../localization";
import "./sidebar-settings.css";

type SidebarEdit = (sidebarFeatures: readonly string[]) => string[];

const pin = (id: FeatureId): SidebarEdit => (stored) => (stored.includes(id) ? [...stored] : [...stored, id]);

const unpin = (id: FeatureId): SidebarEdit => (stored) => stored.filter((pinned) => pinned !== id);

/** Swaps a feature with its neighbour among the shown ones, keeping ids this version lacks at the end. */
const move = (id: FeatureId, offset: -1 | 1): SidebarEdit => (stored) => {
  const shown = pinnedFeatureIds(stored);
  const index = shown.indexOf(id);
  const target = index + offset;
  if (index >= 0 && target >= 0 && target < shown.length) [shown[index], shown[target]] = [shown[target], shown[index]];
  return [...shown, ...stored.filter((other) => !isFeatureId(other))];
};

// Each change applies to the sidebar as last saved, one after another, so quick clicks never undo each other.
let saving: Promise<unknown> = Promise.resolve();

function changeSidebar(edit: SidebarEdit) {
  const change = saving.then(async () => {
    const { sidebarFeatures } = await window.tigerDuck.getDeviceSettings();
    await setDeviceSetting("sidebarFeatures", edit(sidebarFeatures));
  });
  saving = change.catch(() => {});
  return change;
}

/** Mac's Sidebar settings tab: pinned features with move and remove buttons beside the ones left to pin. */
export function SidebarSettings() {
  const messages = useMessages();
  const settings = useDeviceSettings();
  const [saveFailed, setSaveFailed] = useState(false);
  const stored = settings?.sidebarFeatures;
  const pinned = stored ? pinnedFeatureIds(stored) : [];
  const available = stored ? features.filter(({ id }) => !stored.includes(id)).map(({ id }) => id) : [];

  function change(edit: SidebarEdit) {
    setSaveFailed(false);
    changeSidebar(edit).catch(() => setSaveFailed(true));
  }

  function button(label: TranslationKey, Icon: LucideIcon, onClick: () => void, disabled = false) {
    return (
      <button type="button" aria-label={messages[label]} title={messages[label]} disabled={disabled} onClick={onClick}>
        <Icon size={17} aria-hidden="true" />
      </button>
    );
  }

  return (
    <section className="settings-section sidebar-settings">
      <p className="sidebar-settings-description">{messages.desktop_settings_sidebar_description}</p>
      {stored && (
        <div className="sidebar-settings-lists">
          <FeatureList
            title="desktop_settings_sidebar_pinned"
            Icon={Pin}
            ids={pinned}
            emptyMessage="desktop_settings_sidebar_empty_pinned"
            actions={(id, index) => (
              <>
                {button("desktop_settings_sidebar_move_up", ChevronUp, () => change(move(id, -1)), index === 0)}
                {button("desktop_settings_sidebar_move_down", ChevronDown, () => change(move(id, 1)), index === pinned.length - 1)}
                <span className="sidebar-settings-remove">
                  {button("desktop_settings_sidebar_remove", CircleMinus, () => change(unpin(id)))}
                </span>
              </>
            )}
          />
          <FeatureList
            title="desktop_settings_sidebar_available"
            Icon={LayoutGrid}
            ids={available}
            emptyMessage="desktop_settings_sidebar_empty_available"
            actions={(id) => (
              <span className="sidebar-settings-pin">
                {button("desktop_settings_sidebar_pin", CirclePlus, () => change(pin(id)))}
              </span>
            )}
          />
        </div>
      )}
      {saveFailed && <p role="alert">{messages.bulletin_save_failed_title}</p>}
    </section>
  );
}

interface FeatureListProps {
  title: TranslationKey;
  Icon: LucideIcon;
  ids: readonly FeatureId[];
  emptyMessage: TranslationKey;
  actions: (id: FeatureId, index: number) => ReactNode;
}

function FeatureList({ title, Icon, ids, emptyMessage, actions }: FeatureListProps) {
  const messages = useMessages();
  const headingId = useId();
  return (
    <div className="sidebar-settings-list">
      <h2 id={headingId}>
        <Icon size={16} aria-hidden="true" />
        {messages[title]}
      </h2>
      {ids.length === 0 ? (
        <p className="sidebar-settings-empty">{messages[emptyMessage]}</p>
      ) : (
        <ul aria-labelledby={headingId}>
          {ids.map((id, index) => {
            const { label, Icon: FeatureIcon } = featureById(id);
            return (
              <li key={id}>
                <span className="sidebar-settings-feature">
                  <FeatureIcon size={17} aria-hidden="true" />
                  {messages[label]}
                </span>
                <span className="sidebar-settings-actions">{actions(id, index)}</span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
