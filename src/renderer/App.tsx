import { ChevronLeft } from "lucide-react";
import { useEffect, useState } from "react";
import type { BackendSignInError, SchoolLoginSuccess } from "../shared/desktop-api";
import { defaultSidebarFeatures } from "../shared/device-settings";
import type { TranslationKey } from "../shared/localization.mjs";
import { GlobalSyncToolbar } from "./components/GlobalSyncToolbar";
import { MorePage } from "./features/more/MorePage";
import { SchoolLoginScreen } from "./features/school-login/SchoolLoginScreen";
import { PenPalRemovals } from "./features/timetable/PenPalRemovals";
import { useDeviceSettings } from "./device-settings";
import { featureById, pinnedFeatureIds, type FeatureId } from "./feature-registry";
import { useMessages } from "./localization";
import { useSchoolAccount } from "./school-account";
import { Sidebar, type SidebarSelection } from "./Sidebar";
import { useSyncStatus } from "./sync-status";
import { syncTigerSyncOnReturn, useWindowReturn } from "./window-return";

const backendErrorKeys: Record<BackendSignInError, TranslationKey> = {
  "backend-unavailable": "desktop_backend_unavailable",
  "moodle-unreachable": "error_moodle_site_maintenance",
  "moodle-verification-failed": "error_moodle_invalid_token",
};

function BackendNotice() {
  const error = useSyncStatus()?.backendError;
  const messages = useMessages();
  return error ? <p className="school-service-error" role="alert">{messages[backendErrorKeys[error]]}</p> : null;
}

/** Shows a feature where the sidebar has it, or inside More when it is not pinned, as the Mac app routes. */
function selectionShowing(id: FeatureId, pinned: readonly FeatureId[]): SidebarSelection {
  return pinned.includes(id) ? { kind: "feature", id } : { kind: "more", opened: id };
}

function firstSelection(pinned: readonly FeatureId[]): SidebarSelection {
  return pinned[0] ? { kind: "feature", id: pinned[0] } : { kind: "more" };
}

/**
 * Mac's seedSelectionIfNeeded, run at launch (starting from More) and whenever the sidebar changes: a
 * page that is no longer pinned gives way to the first pinned one, else More, and More gives way to the
 * first pinned feature only while the sidebar is the default one. So a customised sidebar opens on More.
 */
function seededSelection(selection: SidebarSelection, sidebarFeatures: readonly string[]): SidebarSelection {
  const pinned = pinnedFeatureIds(sidebarFeatures);
  if (selection.kind === "feature" && !pinned.includes(selection.id)) return firstSelection(pinned);
  const isDefault = JSON.stringify(sidebarFeatures) === JSON.stringify(defaultSidebarFeatures);
  if (selection.kind === "more" && isDefault) return firstSelection(pinned);
  return selection;
}

export function App() {
  const [subtitleHost, setSubtitleHost] = useState<HTMLDivElement | null>(null);
  const [toolbarHost, setToolbarHost] = useState<HTMLDivElement | null>(null);
  const messages = useMessages();
  const sidebarFeatures = useDeviceSettings()?.sidebarFeatures;
  const pinned = sidebarFeatures ? pinnedFeatureIds(sidebarFeatures) : [];
  const [chosenSelection, setSelection] = useState<SidebarSelection & { shareLink?: { id: string; code: string } }>();
  const [seededFor, setSeededFor] = useState<string>();
  const [studentId, setStudentId] = useState<string | null>();
  const [didSkipLogin, setDidSkipLogin] = useState(false);
  const [loginOpen, setLoginOpen] = useState(false);
  const [signedOutBehindLogin, setSignedOutBehindLogin] = useState(false);
  const [schoolLogin, setSchoolLogin] = useState<SchoolLoginSuccess>();
  const [schoolLoginRevision, setSchoolLoginRevision] = useState(0);
  useWindowReturn(syncTigerSyncOnReturn);

  useEffect(() => {
    if (!studentId || !sidebarFeatures) return;
    const receive = async () => {
      const code = await window.tigerDuck.takeTimetableLink();
      if (code) setSelection({
        ...selectionShowing("classTable", pinnedFeatureIds(sidebarFeatures)),
        shareLink: { id: crypto.randomUUID(), code },
      });
    };
    const unsubscribe = window.tigerDuck.onTimetableLinkAvailable(() => void receive());
    void receive();
    return unsubscribe;
  }, [studentId, sidebarFeatures]);

  // Signing in or out in either window updates this one.
  useSchoolAccount((update) => {
    setStudentId(update.studentId);
    if (update.kind === "signed-in") {
      setSignedOutBehindLogin(false);
      setSchoolLogin(update.login);
      setSchoolLoginRevision((revision) => revision + 1);
      setLoginOpen(false);
    } else if (update.kind === "signed-out") {
      setSchoolLogin(undefined);
      setDidSkipLogin(false);
      // An open sign-in screen stays, so a sign-in as another student, which signs the earlier one
      // out first, can still show why the new password was refused. Otherwise, like a launch, the
      // next sign-in starts from More and is seeded again.
      if (loginOpen) setSignedOutBehindLogin(true);
      else setSelection(undefined);
    }
  });

  function closeLogin() {
    setLoginOpen(false);
    if (signedOutBehindLogin) setSelection(undefined);
    setSignedOutBehindLogin(false);
  }

  if (studentId === undefined || !sidebarFeatures) return null;
  const sidebarKey = JSON.stringify(sidebarFeatures);
  if (!chosenSelection || sidebarKey !== seededFor) {
    setSeededFor(sidebarKey);
    setSelection(seededSelection(chosenSelection ?? { kind: "more" }, sidebarFeatures));
    return null;
  }
  const selection = chosenSelection;

  if (studentId === null && !didSkipLogin && !loginOpen) {
    return (
      <SchoolLoginScreen
        onSkip={() => {
          setSelection(selectionShowing("announcements", pinned));
          setDidSkipLogin(true);
        }}
      />
    );
  }

  const pageProps = {
    subtitleHost,
    toolbarHost,
    shareLink: selection.shareLink,
    studentId,
    onLogin: () => setLoginOpen(true),
  };
  const shownFeature = selection.kind === "feature" ? selection.id : selection.opened;
  const title: TranslationKey = shownFeature === "gpa"
    ? "desktop_score_title"
    : shownFeature ? featureById(shownFeature).label : "feature_more";
  // More's own list has no toolbar on the Mac app; the pages it opens do.
  const syncServices = shownFeature ? featureById(shownFeature).syncServices : null;
  // A key per place keeps a feature opened inside More separate from the same feature pinned in the sidebar.
  const pageKey = `${selection.kind}-${shownFeature ?? ""}-${schoolLoginRevision}`;

  function page() {
    if (shownFeature) {
      const { Page } = featureById(shownFeature);
      return <Page key={pageKey} {...pageProps} />;
    }
    return <MorePage key={pageKey} onOpen={(opened) => setSelection({ kind: "more", opened })} />;
  }

  // The page stays mounted behind the sign-in screen so Back returns to it unchanged.
  return (
    <>
      <div className="app-shell" hidden={loginOpen}>
        <Sidebar
          pinned={pinned}
          selection={selection}
          onSelect={setSelection}
          onOpenSettings={() => void window.tigerDuck.openSettingsWindow().catch(() => {})}
        />
        <main aria-labelledby="page-title">
          <header className="page-header">
            <div className="page-title">
              {selection.kind === "more" && selection.opened && (
                <button
                  type="button"
                  className="page-back"
                  aria-label={messages.action_back}
                  title={messages.action_back}
                  onClick={() => setSelection({ kind: "more" })}
                >
                  <ChevronLeft size={20} aria-hidden="true" />
                </button>
              )}
              <div>
                <h1 id="page-title">{messages[title]}</h1>
                {(shownFeature === "classTable" || shownFeature === "gpa") && <div ref={setSubtitleHost} />}
              </div>
            </div>
            <div className="page-header-end">
              {(shownFeature === "gpa" || shownFeature === "informationSystem") && studentId && <div ref={setToolbarHost} />}
              {studentId && (
                <span className="school-login-status" role="status">
                  {messages.desktop_settings_signed_in_ntust}
                </span>
              )}
              {syncServices && <GlobalSyncToolbar services={syncServices} signedIn={!!studentId} />}
            </div>
          </header>
          {schoolLogin?.passwordSaved === false && (
            <p className="school-login-status" aria-live="polite">{messages.desktop_school_password_not_saved}</p>
          )}
          {studentId && <BackendNotice key={studentId} />}
          <PenPalRemovals key={`${studentId}-${schoolLoginRevision}`}>{page()}</PenPalRemovals>
        </main>
      </div>
      {loginOpen && (
        <SchoolLoginScreen
          initialStudentId={studentId ?? undefined}
          onBack={closeLogin}
        />
      )}
    </>
  );
}
