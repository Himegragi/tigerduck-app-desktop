import { ArrowUpRight, GraduationCap, Landmark, Search, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { courseLanguage } from "../../../shared/course-overrides";
import { informationSystemCategories, informationSystemLinkOpens, type InformationSystemCategory, type InformationSystemGroup, type InformationSystemLanguage, type InformationSystemResult } from "../../../shared/information-system";
import type { TranslationKey } from "../../../shared/localization.mjs";
import { LoginRequired, type SchoolPageProps, SchoolSessionExpiredPrompt } from "../../components/LoginRequired";
import { RefreshButton } from "../../components/RefreshButton";
import { SyncStatusDot } from "../../components/SyncStatusDot";
import { formatMessage, useLocalization, useMessages } from "../../localization";
import { useSyncStatus } from "../../sync-status";
import { scoreErrorText } from "../scores/score-error-text";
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

type InformationSystemPageProps = SchoolPageProps & { toolbarHost?: HTMLDivElement | null };
type DirectoryFailure = Extract<InformationSystemResult, { error: string }>;

export function InformationSystemPage({ studentId, onLogin, toolbarHost }: InformationSystemPageProps) {
  const { locale } = useLocalization();
  if (!studentId) {
    return <LoginRequired messageKey="common_sign_in_required_feature" onLogin={onLogin} />;
  }
  const language = courseLanguage(locale);
  return <InformationSystemDirectory key={`${studentId}:${language}`} language={language} onLogin={onLogin} toolbarHost={toolbarHost} />;
}

function InformationSystemDirectory({ language, onLogin, toolbarHost }: Pick<InformationSystemPageProps, "onLogin" | "toolbarHost"> & {
  language: InformationSystemLanguage;
}) {
  const messages = useMessages();
  const syncStatus = useSyncStatus();
  const [groups, setGroups] = useState<InformationSystemGroup[]>();
  const [fetchedAt, setFetchedAt] = useState<string>();
  const [failure, setFailure] = useState<DirectoryFailure>();
  const [pending, setPending] = useState(true);
  const [loading, setLoading] = useState(false);
  const [attempt, setAttempt] = useState(0);

  function refresh() {
    if (pending) {
      void window.tigerDuck.hurryTransientReads().catch(() => {});
      return;
    }
    setPending(true);
    setAttempt(previous => previous + 1);
  }

  useEffect(() => {
    let current = true;
    async function load() {
      if (attempt === 0) {
        const cached = await window.tigerDuck.getCachedInformationSystem(language).catch(() => undefined);
        if (!current) return;
        setGroups(cached?.snapshot?.groups);
        setFetchedAt(cached?.snapshot?.fetchedAt);
        if (cached?.error) setFailure({ error: cached.error });
        if (cached?.fresh || cached?.error) {
          setPending(false);
          return;
        }
      }
      setLoading(true);
      const result = await window.tigerDuck.getInformationSystem(language, true)
        .catch((): DirectoryFailure => ({ error: "invalid-response" }));
      if (!current) return;
      if ("groups" in result) {
        setGroups(result.groups);
        setFetchedAt(result.fetchedAt);
        setFailure(undefined);
      } else {
        if (result.error === "sign-in-required" && result.cachedGroups) setGroups(result.cachedGroups);
        setFailure(result);
      }
      setLoading(false);
      setPending(false);
    }
    void load();
    return () => { current = false; };
  }, [language, attempt]);

  return (
    <>
      {toolbarHost && createPortal(
        <div className="sync-toolbar">
          <SyncStatusDot source={{
            name: messages.feature_information_system,
            Icon: Landmark,
            state: failure && !loading ? "failed" : fetchedAt ? "ok" : "unknown",
            syncing: loading,
          }} lastSyncedAt={fetchedAt} />
          <RefreshButton disabled={pending && !(loading && syncStatus?.retryWaiting)} onRefresh={refresh} />
        </div>,
        toolbarHost,
      )}
      {failure?.error === "sign-in-required" && (
        <SchoolSessionExpiredPrompt onLogin={onLogin} />
      )}
      {groups ? <InformationSystemLinks directory={groups} /> : pending ? (
        <div className="empty-state"><progress aria-label={messages.feature_information_system} /></div>
      ) : failure && failure.error !== "sign-in-required" && <InformationSystemLoadFailure failure={failure} onRetry={refresh} />}
    </>
  );
}

function InformationSystemLoadFailure({ failure, onRetry }: { failure: DirectoryFailure; onRetry: () => void }) {
  const messages = useMessages();
  const message = failure.error === "not-signed-in" ? messages.common_not_signed_in
    : failure.error === "sign-in-failed" ? scoreErrorText(messages, "sign-in-failed", failure.reason)
    : failure.error === "unreachable" ? messages.error_network_unavailable : messages.error_invalid_server_response;
  return (
    <div className="empty-state information-system-load-failure">
      <TriangleAlert size={36} aria-hidden="true" />
      <h2>{messages.information_system_load_failed}</h2>
      <p role="alert">{message}</p>
      <button type="button" onClick={onRetry}>{messages.action_retry}</button>
    </div>
  );
}

function InformationSystemLinks({ directory }: { directory: InformationSystemGroup[] }) {
  const { locale, messages } = useLocalization();
  const [selectedCategory, setSelectedCategory] = useState<InformationSystemCategory | null>(null);
  const [query, setQuery] = useState("");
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
      {!visibleGroups.length && (
        <div className="empty-state information-system-no-results" role="status">
          <Search size={36} aria-hidden="true" />
          <h2>{query ? formatMessage(messages.information_system_no_results_query, query) : messages.information_system_no_results}</h2>
          <p>{messages.information_system_no_results_hint}</p>
        </div>
      )}
      {visibleGroups.map(({ category, links }) => (
        <section key={category} aria-labelledby={`portal-${category}`}>
          <h2 id={`portal-${category}`}>{messages[categoryLabels[category]]}</h2>
          <ul>
            {links.map(({ name, url }, index) => (
              <li key={index}>
                <button
                  type="button"
                  disabled={!informationSystemLinkOpens(new URL(url))}
                  onClick={() => void window.tigerDuck.openInformationSystemLink(url).catch(() => {})}
                >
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
