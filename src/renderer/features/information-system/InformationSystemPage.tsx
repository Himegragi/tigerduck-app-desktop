import { ArrowUpRight, GraduationCap, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { courseLanguage } from "../../../shared/course-overrides";
import { informationSystemCategories, type InformationSystemCategory, type InformationSystemLanguage, type InformationSystemResult } from "../../../shared/information-system";
import type { TranslationKey } from "../../../shared/localization.mjs";
import { LoginRequired, type SchoolPageProps } from "../../components/LoginRequired";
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

// Matches PortalLink.campusHosts in the Mac app.
const campusOnlyHosts = new Set(["software.ntust.edu.tw", "ccdoc.ntust.edu.tw"]);

export function InformationSystemPage({ studentId, onLogin }: SchoolPageProps) {
  const { locale } = useLocalization();
  if (!studentId) {
    return <LoginRequired messageKey="common_sign_in_required_feature" onLogin={onLogin} />;
  }
  const language = courseLanguage(locale);
  return <InformationSystemDirectory key={`${studentId}:${language}`} language={language} />;
}

function InformationSystemDirectory({ language }: { language: InformationSystemLanguage }) {
  const { locale, messages } = useLocalization();
  const [directory, setDirectory] = useState<InformationSystemResult>();
  const [selectedCategory, setSelectedCategory] = useState<InformationSystemCategory | null>(null);
  const [query, setQuery] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    void window.tigerDuck.getInformationSystem(language).then(
      (result) => { if (current) setDirectory(result); },
      () => { if (current) setDirectory({ error: "invalid-response" }); },
    );
    return () => { current = false; };
  }, [language, attempt]);

  if (directory === undefined) {
    return <div className="empty-state"><progress aria-label={messages.feature_information_system} /></div>;
  }
  if (!Array.isArray(directory)) {
    if (directory.error === "session-expired") {
      return <div className="empty-state"><p role="alert">{messages.score_error_sign_in_expired}</p></div>;
    }
    const message = directory.error === "unreachable" ? messages.error_network_unavailable : messages.error_invalid_server_response;
    return (
      <div className="empty-state information-system-load-failure">
        <TriangleAlert size={36} aria-hidden="true" />
        <h2>{messages.information_system_load_failed}</h2>
        <p role="alert">{message}</p>
        <button type="button" onClick={() => {
          setDirectory(undefined);
          setAttempt((previous) => previous + 1);
        }}>{messages.action_retry}</button>
      </div>
    );
  }
  const campusOnlyLabel = messages.information_system_campus_network_only;
  const fold = (text: string) => text.toLocaleLowerCase(locale).normalize("NFD").replace(/\p{M}/gu, "");
  const needle = fold(query.trim());
  const categoryGroups = selectedCategory === null
    ? directory
    : directory.filter(({ category }) => category === selectedCategory);
  const visibleGroups = needle ? categoryGroups.map(({ category, links }) => ({
    category,
    links: fold(messages[categoryLabels[category]]).includes(needle)
      ? links
      : links.filter(({ name }) => fold(name).includes(needle)),
  })).filter(({ links }) => links.length > 0) : categoryGroups;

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
      <div className="information-system-categories" role="group" aria-label={messages.information_system_all_services}>
        <button type="button" aria-pressed={selectedCategory === null} onClick={() => setSelectedCategory(null)}>
          {messages.information_system_all_services}
        </button>
        {informationSystemCategories.map(category => (
          <button
            key={category}
            type="button"
            aria-pressed={selectedCategory === category}
            onClick={() => setSelectedCategory(current => current === category ? null : category)}
          >
            {messages[categoryLabels[category]]}
          </button>
        ))}
      </div>
      {!visibleGroups.length && <p role="status">{messages.desktop_bulletins_no_matches}</p>}
      {visibleGroups.map(({ category, links }) => (
        <section key={category} aria-labelledby={`portal-${category}`}>
          <h2 id={`portal-${category}`}>{messages[categoryLabels[category]]}</h2>
          <ul>
            {links.map(({ name, url }, index) => (
              <li key={index}>
                <button type="button" onClick={() => void window.tigerDuck.openInformationSystemLink(url).catch(() => {})}>
                  <span>{name}</span>
                  {campusOnlyHosts.has(URL.parse(url)?.hostname ?? "") && (
                    <span className="information-system-campus-only" role="img" aria-label={campusOnlyLabel} title={campusOnlyLabel}>
                      <GraduationCap size={16} aria-hidden="true" />
                    </span>
                  )}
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
