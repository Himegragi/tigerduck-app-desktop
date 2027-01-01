import { Hand, Server, Trash2, type LucideIcon } from "lucide-react";
import type { AboutLink } from "../../../../shared/about-links";
import type { TranslationKey } from "../../../../shared/localization.mjs";
import { useMessages } from "../../../localization";

/** The links at the foot of Mac's TigerSync tab, in its order and with its icons. */
const links: readonly { link: AboutLink; label: TranslationKey; Icon: LucideIcon }[] = [
  { link: "learn-more-tigersync", label: "settings_learn_more_backend", Icon: Server },
  { link: "privacy-policy", label: "onboarding_privacy_policy_label", Icon: Hand },
  { link: "delete-account", label: "onboarding_privacy_delete_account_label", Icon: Trash2 },
];

export function TigerSyncLinks() {
  const messages = useMessages();
  return (
    <ul className="tigersync-links">
      {links.map(({ link, label, Icon }) => (
        <li key={link}>
          <button type="button" onClick={() => void window.tigerDuck.openAboutLink(link).catch(() => {})}>
            <Icon size={14} aria-hidden="true" />
            {messages[label]}
          </button>
        </li>
      ))}
    </ul>
  );
}
