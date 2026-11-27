import { ExternalLink } from "lucide-react";
import { useEffect, useState } from "react";
import type { BulletinDetail, BulletinSummary } from "../../../shared/bulletins";
import { useMessages } from "../../localization";
import { BulletinBody } from "./BulletinBody";
import { BulletinMetadata } from "./bulletin-metadata";

export function BulletinDetailPane({ selected, publisherLabels }: {
  selected: BulletinSummary;
  publisherLabels: ReadonlyMap<string, string>;
}) {
  const messages = useMessages();
  const [detail, setDetail] = useState<BulletinDetail>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const { id } = selected;

  useEffect(() => {
    let active = true;
    async function loadDetail() {
      if (attempt === 0) {
        const cached = await window.tigerDuck.getCachedBulletin(id).catch(() => undefined);
        if (!active) return;
        if (cached) setDetail(cached);
      }

      try {
        const result = await window.tigerDuck.getBulletin(id);
        if (active) setDetail(result);
      } catch {
        if (active) setFailed(true);
      }
    }
    void loadDetail();
    return () => { active = false; };
  }, [id, attempt]);

  if (failed && !detail) {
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
        {selected.summary?.trim() && <BulletinBody markdown={selected.summary.trim()} />}
      </>
    );
  }
  if (!detail) return <progress aria-label={selected.title} />;

  const body = detail.body || selected.summary?.trim();

  function openSource() {
    void window.tigerDuck.openBulletinSource(id).catch(() => {});
  }

  return (
    <article>
      <h2>{detail.title}</h2>
      <BulletinMetadata bulletin={detail} publisherLabels={publisherLabels} showTime />
      {body ? <BulletinBody markdown={body} /> : <p>{messages.desktop_bulletins_no_body}</p>}
      {detail.hasSource && (
        <button type="button" className="bulletin-action" onClick={openSource}>
          <ExternalLink size={16} aria-hidden="true" />
          {messages.bulletin_source_link_label}
        </button>
      )}
    </article>
  );
}
