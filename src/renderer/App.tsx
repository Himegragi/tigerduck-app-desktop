import { ChevronLeft } from "lucide-react";
import { useEffect, useState } from "react";
import type { BackendSignInError, SchoolLoginSuccess } from "../shared/desktop-api";
import { defaultSidebarFeatures } from "../shared/device-settings";
import type { TranslationKey } from "../shared/localization.mjs";
import type { AssignmentFilter } from "./features/assignments/AssignmentsPage";
import { MorePage } from "./features/more/MorePage";
import { SchoolLoginScreen } from "./features/school-login/SchoolLoginScreen";
import { SettingsPage } from "./features/settings/SettingsPage";
import { useDeviceSettings } from "./device-settings";
import { featureById, pinnedFeatureIds, type FeatureId } from "./feature-registry";
import { useMessages } from "./localization";
import { Sidebar, type SidebarSelection } from "./Sidebar";
import { syncTigerSyncOnReturn, useWindowReturn } from "./window-return";

const backendErrorKeys: Record<BackendSignInError, TranslationKey> = {
  "backend-unavailable": "error_sign_in_failed",
  "moodle-unreachable": "error_moodle_site_maintenance",
  "moodle-verification-failed": "error_moodle_invalid_token",
};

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
  const messages = useMessages();
  const sidebarFeatures = useDeviceSettings()?.sidebarFeatures;
  const pinned = sidebarFeatures ? pinnedFeatureIds(sidebarFeatures) : [];
  const [chosenSelection, setSelection] = useState<SidebarSelection>();
  const [seededFor, setSeededFor] = useState<string>();
  const [initialAssignmentId, setInitialAssignmentId] = useState<number>();
  const [assignmentFilter, setAssignmentFilter] = useState<AssignmentFilter>("incomplete");
  const [studentId, setStudentId] = useState<string | null>();
  const [didSkipLogin, setDidSkipLogin] = useState(false);
  const [loginOpen, setLoginOpen] = useState(false);
  const [schoolLogin, setSchoolLogin] = useState<SchoolLoginSuccess>();
  const [schoolLoginRevision, setSchoolLoginRevision] = useState(0);
  const backendError = schoolLogin?.backendError;
  useWindowReturn(syncTigerSyncOnReturn);
  useEffect(() => {
    void window.tigerDuck.getSchoolStudentId().then(setStudentId, () => setStudentId(null));
  }, []);

  function signIn(result: SchoolLoginSuccess) {
    setStudentId(result.studentId);
    setSchoolLogin(result);
    setSchoolLoginRevision((revision) => revision + 1);
    setLoginOpen(false);
  }

  function select(next: SidebarSelection) {
    setInitialAssignmentId(undefined);
    setSelection(next);
  }

  if (studentId === undefined || !sidebarFeatures) return null;
  const sidebarKey = JSON.stringify(sidebarFeatures);
  if (!chosenSelection || sidebarKey !== seededFor) {
    setSeededFor(sidebarKey);
    setSelection(seededSelection(chosenSelection ?? { kind: "more" }, sidebarFeatures));
    return null;
  }
  const selection = chosenSelection;

  if (studentId === null && !didSkipLogin) {
    return (
      <SchoolLoginScreen
        onSignedIn={signIn}
        onSkip={() => {
          setSelection(selectionShowing("announcements", pinned));
          setDidSkipLogin(true);
        }}
      />
    );
  }

  const pageProps = {
    studentId,
    onLogin: () => setLoginOpen(true),
    initialAssignmentId,
    assignmentFilter,
    onAssignmentFilterChange: setAssignmentFilter,
    onOpenAssignment: (id: number) => {
      setInitialAssignmentId(id);
      setSelection(selectionShowing("assignments", pinned));
    },
  };
  const shownFeature = selection.kind === "feature" ? selection.id : selection.kind === "more" ? selection.opened : undefined;
  const title: TranslationKey = shownFeature
    ? featureById(shownFeature).label
    : selection.kind === "settings" ? "feature_settings" : "feature_more";
  // A key per place keeps a feature opened inside More separate from the same feature pinned in the sidebar.
  const pageKey = `${selection.kind}-${shownFeature ?? ""}-${schoolLoginRevision}`;

  function page() {
    if (shownFeature) {
      const { Page } = featureById(shownFeature);
      return <Page key={pageKey} {...pageProps} />;
    }
    if (selection.kind === "more") return <MorePage key={pageKey} onOpen={(opened) => select({ kind: "more", opened })} />;
    return (
      <SettingsPage
        key={pageKey}
        {...pageProps}
        onSignedOut={() => {
          setStudentId(null);
          setSchoolLogin(undefined);
          // Like a launch, the next sign-in starts from More and is seeded again.
          setSelection(undefined);
          setInitialAssignmentId(undefined);
          setLoginOpen(false);
          setDidSkipLogin(false);
        }}
      />
    );
  }

  // The page stays mounted behind the sign-in screen so Back returns to it unchanged.
  return (
    <>
      <div className="app-shell" hidden={loginOpen}>
        <Sidebar
          pinned={pinned}
          selection={selection}
          onSelect={select}
          onOpenSettings={() => {
            // Until account and TigerSync move into the settings window, the main window keeps
            // their first-version page and the sidebar entry opens both.
            select({ kind: "settings" });
            void window.tigerDuck.openSettingsWindow().catch(() => {});
          }}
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
                  onClick={() => select({ kind: "more" })}
                >
                  <ChevronLeft size={20} aria-hidden="true" />
                </button>
              )}
              <h1 id="page-title">{messages[title]}</h1>
            </div>
            {studentId && (
              <span className="school-login-status" role="status">
                {messages.desktop_settings_signed_in_ntust}
              </span>
            )}
          </header>
          {schoolLogin?.passwordSaved === false && (
            <p className="school-login-status" aria-live="polite">{messages.desktop_school_password_not_saved}</p>
          )}
          {studentId && backendError && (
            <p className="school-login-error" role="alert">{messages[backendErrorKeys[backendError]]}</p>
          )}
          {page()}
        </main>
      </div>
      {loginOpen && (
        <SchoolLoginScreen
          initialStudentId={studentId ?? undefined}
          onBack={() => setLoginOpen(false)}
          onSignedIn={signIn}
        />
      )}
    </>
  );
}
