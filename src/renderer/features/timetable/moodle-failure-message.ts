import type { Localization } from "../../../shared/localization.mjs";
import type { MoodleFailure } from "../../../shared/moodle-failure";
import { formatMessage } from "../../localization";

/** The words Mac's `MoodleFailure.message(for:)` gives each failure. */
export function moodleFailureMessage(messages: Localization["messages"], failure: MoodleFailure) {
  switch (failure.kind) {
    case "unreachable": return messages.error_network_unavailable;
    case "invalid-token": return messages.error_moodle_invalid_token;
    case "invalid-credentials": return messages.error_moodle_invalid_credentials;
    case "missing-credentials": return messages.error_moodle_missing_credentials;
    case "webservice-disabled": return messages.error_moodle_webservice_disabled;
    case "site-maintenance": return messages.error_moodle_site_maintenance;
    case "http-status": return formatMessage(messages.error_moodle_http_status_format, String(failure.status));
    case "malformed": return formatMessage(messages.error_moodle_malformed_response_format, failure.detail);
    case "sign-in-rejected": return failure.reason
      ? formatMessage(messages.error_moodle_sso_rejected_with_reason, failure.reason) : messages.error_moodle_sso_rejected;
    case "sign-in-not-accepted": return messages.common_auto_sign_in_failed;
    case "download-not-saved": return messages.browser_download_failed;
    case "file-not-opened": return messages.file_viewer_cannot_show;
  }
}
