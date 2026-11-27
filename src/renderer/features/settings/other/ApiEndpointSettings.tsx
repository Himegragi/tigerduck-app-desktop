import { useEffect, useId, useState } from "react";
import type { BackendEndpointSaveResult, BackendEndpointState } from "../../../../shared/backend-endpoint";
import type { TranslationKey } from "../../../../shared/localization.mjs";
import { useMessages } from "../../../localization";
import "./api-endpoint-settings.css";

type Outcome = { error: string } | { note: TranslationKey } | undefined;

const rejectionKeys = {
  malformed: "settings_api_endpoint_error_malformed",
  insecure: "settings_api_endpoint_error_insecure",
  "not-backend": "settings_api_endpoint_error_not_backend",
  "save-failed": "settings_api_endpoint_error_save_failed",
} as const satisfies Record<string, TranslationKey>;

/**
 * Mac's Other ▸ API endpoint sections (MacOtherSettingsView): the endpoint in use, then a field to
 * change it. Both sections share one draft and one check, so they live in one component.
 */
export function ApiEndpointSettings() {
  const messages = useMessages();
  const [endpoint, setEndpoint] = useState<BackendEndpointState>();
  const [draft, setDraft] = useState("");
  const [checking, setChecking] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>();
  const effectiveId = useId();
  const changeId = useId();
  const noteId = useId();

  useEffect(() => {
    let current = true;
    void window.tigerDuck.getBackendEndpoint().then((state) => {
      if (!current) return;
      setEndpoint(state);
      setDraft((previous) => previous || (state.saved ?? ""));
    });
    return () => {
      current = false;
    };
  }, []);

  async function save() {
    setChecking(true);
    setOutcome(undefined);
    let result: BackendEndpointSaveResult;
    try {
      result = await window.tigerDuck.saveBackendEndpoint(draft);
    } catch {
      result = { ok: false, error: "save-failed" };
    } finally {
      setChecking(false);
    }
    if (result.ok) {
      setEndpoint(result.endpoint);
      setDraft(result.endpoint.saved ?? "");
      setOutcome({ note: result.rewritten ? "settings_api_endpoint_saved_rewritten" : "settings_api_endpoint_saved" });
    } else if (result.error === "unreachable") {
      setOutcome({ error: messages.settings_api_endpoint_error_unreachable.replace("%1$s", () => result.detail) });
    } else {
      setOutcome({ error: messages[rejectionKeys[result.error]] });
    }
  }

  return (
    <>
      <section className="settings-section" aria-labelledby={effectiveId}>
        <h2 id={effectiveId}>{messages.settings_api_endpoint_effective_title}</h2>
        <div className="settings-row">
          <p className="api-endpoint-url">{endpoint?.effective}</p>
        </div>
      </section>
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
            <button type="button" disabled={checking || !draft.trim()} onClick={() => void save()}>
              {checking ? messages.settings_api_endpoint_checking : messages.action_save}
            </button>
          </div>
        </div>
        <p className="api-endpoint-footer" id={noteId}>{messages.settings_api_endpoint_https_note}</p>
      </section>
    </>
  );
}
