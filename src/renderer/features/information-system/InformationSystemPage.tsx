import { ArrowUpRight, LockKeyhole } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { courseLanguage } from "../../../shared/course-overrides";
import type { InformationSystemCategory, InformationSystemGroup, InformationSystemLanguage } from "../../../shared/information-system";
import type { TranslationKey } from "../../../shared/localization.mjs";
import type { SchoolPageProps } from "../../components/LoginRequired";
import { RefreshButton } from "../../components/RefreshButton";
import { useLocalization, useMessages } from "../../localization";
import "./information-system.css";

const categoryLabels: Record<InformationSystemCategory, TranslationKey> = {
  "service-1": "information_system_category_curriculum",
  "service-2": "information_system_category_personal_info",
  "service-3": "information_system_category_campus_life",
  "service-4": "information_system_category_financial_support",
  "service-5": "information_system_category_activities",
  "service-6": "information_system_category_resources",
};

type InformationSystemPageProps = SchoolPageProps & { toolbarHost?: HTMLDivElement | null };

export function InformationSystemPage({ studentId, toolbarHost }: InformationSystemPageProps) {
  const { locale, messages } = useLocalization();
  if (!studentId) {
    return (
      <div className="empty-state">
        <LockKeyhole size={30} aria-hidden="true" />
        <h2>{messages.common_not_signed_in}</h2>
        <p>{messages.common_sign_in_required_feature}</p>
      </div>
    );
  }
  const language = courseLanguage(locale);
  return <InformationSystemDirectory key={`${studentId}:${language}`} language={language} toolbarHost={toolbarHost} />;
}

function InformationSystemDirectory({ language, toolbarHost }: Pick<InformationSystemPageProps, "toolbarHost"> & {
  language: InformationSystemLanguage;
}) {
  const messages = useMessages();
  const [groups, setGroups] = useState<InformationSystemGroup[] | null>();
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);

  function refresh() {
    if (loading) return;
    setLoading(true);
    setAttempt((previous) => previous + 1);
  }

  useEffect(() => {
    let current = true;
    async function load() {
      const result = await window.tigerDuck.getInformationSystem(language, attempt > 0).catch(() => null);
      if (!current) return;
      setGroups((previous) => result ?? previous ?? null);
      setLoading(false);
    }
    void load();
    return () => { current = false; };
  }, [language, attempt]);

  return (
    <>
      {toolbarHost && createPortal(
        <div className="sync-toolbar">
          {loading && (
            <span className="information-system-progress" role="status" aria-label={messages.sync_status_syncing}>
              <svg className="sync-status-ring" data-state={groups ? "ok" : "unknown"} viewBox="0 0 12 12" aria-hidden="true">
                <circle cx="6" cy="6" r="5" pathLength="100" strokeDasharray="80 100" />
              </svg>
            </span>
          )}
          <RefreshButton disabled={loading} onRefresh={refresh} />
        </div>,
        toolbarHost,
      )}
      {!groups ? (
        <div className="empty-state">
          {loading ? <progress aria-label={messages.feature_information_system} />
            : <p role="alert">{messages.error_invalid_server_response}</p>}
        </div>
      ) : (
        <div className="information-system-page">
          {groups.map(({ category, links }) => (
            <section key={category} aria-labelledby={`portal-${category}`}>
              <h2 id={`portal-${category}`}>{messages[categoryLabels[category]]}</h2>
              <ul>
                {links.map(({ name, url }, index) => (
                  <li key={index}>
                    <button type="button" onClick={() => void window.tigerDuck.openInformationSystemLink(url).catch(() => {})}>
                      <span>{name}</span>
                      <ArrowUpRight size={16} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </>
  );
}
