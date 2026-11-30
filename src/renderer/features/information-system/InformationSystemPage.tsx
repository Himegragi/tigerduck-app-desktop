import { ArrowUpRight, GraduationCap, LockKeyhole } from "lucide-react";
import { useEffect, useState } from "react";
import type { InformationSystemCategory, InformationSystemGroup } from "../../../shared/information-system";
import type { TranslationKey } from "../../../shared/localization.mjs";
import type { SchoolPageProps } from "../../components/LoginRequired";
import { useMessages } from "../../localization";
import "./information-system.css";

const categoryLabels: Record<InformationSystemCategory, TranslationKey> = {
  "service-1": "information_system_category_curriculum",
  "service-2": "information_system_category_personal_info",
  "service-3": "information_system_category_campus_life",
  "service-4": "information_system_category_financial_support",
  "service-5": "information_system_category_activities",
  "service-6": "information_system_category_resources",
};

export function InformationSystemPage({ studentId }: SchoolPageProps) {
  const messages = useMessages();
  const [groups, setGroups] = useState<InformationSystemGroup[] | null>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!studentId) return;
    let current = true;
    void window.tigerDuck.getInformationSystem("zh").then(
      (result) => { if (current) setGroups(result); },
      () => { if (current) setGroups(null); },
    );
    return () => { current = false; };
  }, [studentId, attempt]);

  if (!studentId) {
    return (
      <div className="empty-state">
        <LockKeyhole size={30} aria-hidden="true" />
        <h2>{messages.common_not_signed_in}</h2>
        <p>{messages.common_sign_in_required_feature}</p>
      </div>
    );
  }
  if (groups === undefined) {
    return <div className="empty-state"><progress aria-label={messages.feature_information_system} /></div>;
  }
  if (groups === null) {
    return (
      <div className="empty-state">
        <p role="alert">{messages.information_system_load_failed}</p>
        <button type="button" className="school-button" onClick={() => {
          setGroups(undefined);
          setAttempt((previous) => previous + 1);
        }}>{messages.action_retry}</button>
      </div>
    );
  }
  if (groups.length === 0) {
    return <div className="empty-state"><p role="status">{messages.information_system_search_empty}</p></div>;
  }
  return (
    <div className="information-system-page">
      {groups.map(({ category, links }) => (
        <section key={category} aria-labelledby={`portal-${category}`}>
          <h2 id={`portal-${category}`}>{messages[categoryLabels[category]]}</h2>
          <ul>
            {links.map(({ name, url, opens, campusOnly }, index) => (
              <li key={index}>
                <button
                  type="button"
                  disabled={!opens}
                  onClick={() => void window.tigerDuck.openInformationSystemLink(url).catch(() => {})}
                >
                  <span>{name}</span>
                  {campusOnly && <GraduationCap role="img" aria-label={messages.information_system_campus_network_only} size={16} />}
                  <ArrowUpRight aria-hidden="true" size={16} />
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
