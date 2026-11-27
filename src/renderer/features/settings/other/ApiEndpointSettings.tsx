import { useEffect, useId, useState } from "react";
import type { BackendEndpointState } from "../../../../shared/backend-endpoint";
import { useMessages } from "../../../localization";
import "./api-endpoint-settings.css";

/** Mac's Other ▸ API endpoint sections (MacOtherSettingsView): the endpoint in use. */
export function ApiEndpointSettings() {
  const messages = useMessages();
  const [endpoint, setEndpoint] = useState<BackendEndpointState>();
  const effectiveId = useId();

  useEffect(() => {
    let current = true;
    void window.tigerDuck.getBackendEndpoint().then((state) => {
      if (current) setEndpoint(state);
    });
    return () => {
      current = false;
    };
  }, []);

  return (
    <section className="settings-section" aria-labelledby={effectiveId}>
      <h2 id={effectiveId}>{messages.settings_api_endpoint_effective_title}</h2>
      <div className="settings-row">
        <p className="api-endpoint-url">{endpoint?.effective}</p>
      </div>
    </section>
  );
}
