import { useState } from "react";
import type { Assignment } from "../../../shared/assignments";
import type { TranslationKey } from "../../../shared/localization.mjs";
import { useMessages } from "../../localization";

export function AssignmentDetail({ item, status }: { item: Assignment; status: TranslationKey | undefined }) {
  const messages = useMessages();
  const [opening, setOpening] = useState(false);
  const [openError, setOpenError] = useState<TranslationKey>();
  const titleId = `assignment-detail-title-${item.id}`;

  async function open(action: () => Promise<void>, failure: TranslationKey) {
    setOpening(true);
    setOpenError(undefined);
    try {
      await action();
    } catch {
      setOpenError(failure);
    } finally {
      setOpening(false);
    }
  }
  return (
    <article className="assignment-detail" id={`assignment-detail-${item.id}`} aria-labelledby={titleId}>
      <h2 id={titleId}>{item.title}</h2>
      {status && <p className="assignment-status">{messages[status]}</p>}
      {item.description && (
        <section>
          <h3>{messages.assignment_detail_description}</h3>
          <p className="assignment-description">{item.description}</p>
        </section>
      )}
      {!!item.attachments?.length && (
        <section>
          <h3>{messages.school_mail_attachments}</h3>
          <ul className="assignment-attachments">
            {item.attachments.map(({ id, name }) => (
              <li key={id}>
                <button
                  type="button"
                  className="assignment-action"
                  disabled={opening}
                  onClick={() => open(() => window.tigerDuck.openAssignmentAttachment(item.id, id),
                    "desktop_assignment_open_attachment_failed")}
                >
                  {name}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <button
        type="button"
        className="assignment-action"
        disabled={opening}
        onClick={() => open(() => window.tigerDuck.openAssignmentInMoodle(item.id),
          "desktop_assignment_open_moodle_failed")}
      >
        {messages.action_open_in_moodle}
      </button>
      {openError && <p role="alert">{messages[openError]}</p>}
    </article>
  );
}
