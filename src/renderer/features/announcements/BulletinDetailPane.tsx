import { ExternalLink } from "lucide-react";
import { useEffect, useState } from "react";
import type { BulletinDetail, BulletinSummary } from "../../../shared/bulletins";
import { useMessages } from "../../localization";
import { BulletinMetadata } from "./bulletin-metadata";

export function BulletinDetailPane({ selected }: { selected: BulletinSummary }) {
  const messages = useMessages();
  const [detail, setDetail] = useState<BulletinDetail>();
  const [failed, setFailed] = useState(false);
  const [sourceFailed, setSourceFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const { id } = selected;

  useEffect(() => {
    let active = true;
    void window.tigerDuck.getBulletin(id).then((result) => {
      if (active) setDetail(result);
    }, () => {
      if (active) setFailed(true);
    });
    return () => { active = false; };
  }, [id, attempt]);

  if (failed) {
    return (
      <>
        <p role="alert">{messages.bulletin_body_load_failed}</p>
        <button
          type="button"
          className="bulletin-action"
          onClick={() => {
            setFailed(false);
            setAttempt((previous) => previous + 1);
          }}
        >
          {messages.action_retry}
        </button>
        {selected.summary && <p className="bulletin-body">{selected.summary}</p>}
      </>
    );
  }
  if (!detail) return <p role="status">{messages.desktop_bulletins_detail_loading}</p>;

  const body = detail.body || selected.summary?.trim();

  function openSource() {
    setSourceFailed(false);
    void window.tigerDuck.openBulletinSource(id).catch(() => setSourceFailed(true));
  }

  return (
    <article>
      <h2>{detail.title}</h2>
      <BulletinMetadata bulletin={detail} rawPublisher={detail.rawPublisher} />
      {body ? <p className="bulletin-body">{body}</p> : <p>{messages.desktop_bulletins_no_body}</p>}
      {detail.hasSource && (
        <button type="button" className="bulletin-action" onClick={openSource}>
          <ExternalLink size={16} aria-hidden="true" />
          {messages.bulletin_source_link_label}
        </button>
      )}
      {sourceFailed && <p role="alert">{messages.desktop_bulletins_open_source_failed}</p>}
    </article>
  );
}
