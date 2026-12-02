import { ArrowUpRight, LockKeyhole } from "lucide-react";
import { useEffect, useState } from "react";
import { courseLanguage } from "../../../shared/course-overrides";
import type { InformationSystemCategory, InformationSystemGroup, InformationSystemLanguage } from "../../../shared/information-system";
import type { TranslationKey } from "../../../shared/localization.mjs";
import type { SchoolPageProps } from "../../components/LoginRequired";
import { useLocalization } from "../../localization";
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
  return <InformationSystemDirectory key={`${studentId}:${language}`} language={language} />;
}

function InformationSystemDirectory({ language }: { language: InformationSystemLanguage }) {
  const { locale, messages } = useLocalization();
  const [groups, setGroups] = useState<InformationSystemGroup[] | null>();
  const [query, setQuery] = useState("");

  useEffect(() => {
    let current = true;
    void window.tigerDuck.getInformationSystem(language).then(
      (result) => { if (current) setGroups(result); },
      () => { if (current) setGroups(null); },
    );
    return () => { current = false; };
  }, [language]);

  if (groups === undefined) {
    return <div className="empty-state"><progress aria-label={messages.feature_information_system} /></div>;
  }
  if (groups === null) {
    return (
      <div className="empty-state">
        <p role="alert">{messages.error_invalid_server_response}</p>
      </div>
    );
  }
  const fold = (text: string) => text.toLocaleLowerCase(locale).normalize("NFD").replace(/\p{M}/gu, "");
  const needle = fold(query.trim());
  const visibleGroups = needle ? groups.map(({ category, links }) => ({
    category,
    links: fold(messages[categoryLabels[category]]).includes(needle)
      ? links
      : links.filter(({ name }) => fold(name).includes(needle)),
  })).filter(({ links }) => links.length > 0) : groups;

  return (
    <div className="information-system-page">
      <input
        className="information-system-search"
        type="search"
        aria-label={messages.information_system_search_prompt}
        placeholder={messages.information_system_search_prompt}
        value={query}
        onChange={event => setQuery(event.currentTarget.value)}
      />
      {needle && !visibleGroups.length && <p role="status">{messages.desktop_bulletins_no_matches}</p>}
      {visibleGroups.map(({ category, links }) => (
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
  );
}
