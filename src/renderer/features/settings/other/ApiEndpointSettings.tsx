import { useEffect, useId, useState } from "react";
import type {
  BackendEndpointChangeNote, BackendEndpointSaveResult, BackendEndpointState,
} from "../../../../shared/backend-endpoint";
import type { TranslationKey } from "../../../../shared/localization.mjs";
import { ConfirmAlert } from "../../../components/ConfirmAlert";
import { useMessages } from "../../../localization";
import "./api-endpoint-settings.css";

type Outcome = { error: string } | { note: TranslationKey } | undefined;

const rejectionKeys = {
  malformed: "settings_api_endpoint_error_malformed",
  insecure: "settings_api_endpoint_error_insecure",
  "not-backend": "settings_api_endpoint_error_not_backend",
  "save-failed": "settings_api_endpoint_error_save_failed",
} as const satisfies Record<string, TranslationKey>;

const outcomeKeys = {
  saved: "settings_api_endpoint_saved",
  "saved-rewritten": "settings_api_endpoint_saved_rewritten",
  reset: "settings_api_endpoint_reset_done",
} as const satisfies Record<string, TranslationKey>;

const noteKeys = {
  "unsynced-data-deleted": "settings_sign_out_unsynced_data",
  "synced-data-stays": "settings_api_endpoint_synced_data_stays",
} as const satisfies Record<BackendEndpointChangeNote, TranslationKey>;

/**
 * Mac's Other ▸ API endpoint sections (MacOtherSettingsView): the endpoint in use, a saved endpoint
 * that no longer passes the rules, then a field to change it. Moving to another backend asks first
 * (Mac's EndpointChangeAlert). The sections share one draft and one check, so they live in one component.
 */
export function ApiEndpointSettings() {
  const messages = useMessages();
  const [endpoint, setEndpoint] = useState<BackendEndpointState>();
  const [draft, setDraft] = useState("");
  const [checking, setChecking] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>();
  const [confirming, setConfirming] = useState<BackendEndpointChangeNote[]>();
  const effectiveId = useId();
  const staleId = useId();
  const changeId = useId();
  const noteId = useId();

  useEffect(() => {
    let current = true;
    void window.tigerDuck.getBackendEndpoint().then((state) => {
      if (!current) return;
      setEndpoint(state);
      setDraft((previous) => previous || (state.saved ?? state.rejected ?? ""));
    });
    return () => {
      current = false;
    };
  }, []);

  async function run(request: () => Promise<BackendEndpointSaveResult>) {
    setChecking(true);
    setOutcome(undefined);
    let result: BackendEndpointSaveResult;
    try {
      result = await request();
    } catch {
      result = { ok: false, error: "save-failed" };
    } finally {
      setChecking(false);
    }
    if (result.ok === "confirm") {
      setConfirming(result.notes);
    } else if (result.ok) {
      setEndpoint(result.endpoint);
      setDraft(result.endpoint.saved ?? "");
      setOutcome({ note: outcomeKeys[result.outcome] });
    } else if (result.error === "unreachable") {
      setOutcome({ error: messages.settings_api_endpoint_error_unreachable.replace("%1$s", () => result.detail) });
    } else {
      setOutcome({ error: messages[rejectionKeys[result.error]] });
    }
  }

  function confirm() {
    setConfirming(undefined);
    void run(() => window.tigerDuck.confirmBackendEndpointChange());
  }

  return (
    <>
      <section className="settings-section" aria-labelledby={effectiveId}>
        <h2 id={effectiveId}>{messages.settings_api_endpoint_effective_title}</h2>
        <div className="settings-row">
          <p className="api-endpoint-url">{endpoint?.effective}</p>
        </div>
      </section>
      {endpoint?.rejected && (
        <section className="settings-section" aria-labelledby={staleId}>
          <h2 id={staleId}>{messages.settings_api_endpoint_stale_title}</h2>
          <div className="settings-row">
            <p className="api-endpoint-stale">{endpoint.rejected}</p>
          </div>
          <p className="api-endpoint-stale-footer">{messages.settings_api_endpoint_stale_description}</p>
        </section>
      )}
      <section className="settings-section" aria-labelledby={changeId}>
        <h2 id={changeId}>{messages.settings_api_endpoint_change_title}</h2>
        <div className="api-endpoint-change">
          <p className="api-endpoint-example" aria-hidden="true">{messages.settings_api_endpoint_placeholder}</p>
          <input
            type="url"
            className="api-endpoint-field"
            aria-label={messages.settings_api_endpoint}
            aria-describedby={noteId}
            placeholder={messages.settings_api_endpoint_placeholder}
            spellCheck={false}
            autoComplete="off"
            value={draft}
            disabled={checking}
            onChange={(event) => setDraft(event.target.value)}
          />
          {outcome && "error" in outcome && <p className="api-endpoint-error" role="alert">{outcome.error}</p>}
          <p className="api-endpoint-note" role="status">{outcome && "note" in outcome ? messages[outcome.note] : ""}</p>
          <div className="api-endpoint-actions">
            <button type="button" disabled={checking || !draft.trim()}
              onClick={() => void run(() => window.tigerDuck.saveBackendEndpoint(draft))}>
              {checking ? messages.settings_api_endpoint_checking : messages.action_save}
            </button>
            <button type="button" className="destructive" disabled={checking || !endpoint?.saved}
              onClick={() => void run(() => window.tigerDuck.resetBackendEndpoint())}>
              {messages.settings_api_endpoint_reset_action}
            </button>
          </div>
        </div>
        <p className="api-endpoint-footer" id={noteId}>{messages.settings_api_endpoint_https_note}</p>
      </section>
      {confirming && (
        <ConfirmAlert title={messages.settings_api_endpoint_change_alert_title}
          message={[messages.settings_api_endpoint_change_alert_message, ...confirming.map((note) => messages[noteKeys[note]])].join("\n")}
          confirmLabel={messages.settings_api_endpoint_change_alert_confirm}
          onConfirm={confirm} onCancel={() => setConfirming(undefined)} />
      )}
    </>
  );
}
