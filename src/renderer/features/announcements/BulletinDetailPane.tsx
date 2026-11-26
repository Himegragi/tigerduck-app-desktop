import { useEffect, useState } from "react";
import type { BulletinDetail, BulletinSummary } from "../../../shared/bulletins";
import { BulletinMetadata } from "./bulletin-metadata";

export function BulletinDetailPane({ selected }: { selected: BulletinSummary }) {
  const [detail, setDetail] = useState<BulletinDetail>();
  const [failed, setFailed] = useState(false);
  const [sourceFailed, setSourceFailed] = useState(false);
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
        <p role="alert">無法載入公告內容。</p>
        <button
          type="button"
          className="bulletin-action"
          onClick={() => {
            setFailed(false);
            setAttempt((previous) => previous + 1);
          }}
        >
          重試
        </button>
        {selected.summary && <p className="bulletin-body">{selected.summary}</p>}
      </>
    );
  }
  if (!detail) return <p role="status">正在載入公告內容…</p>;

  const body = detail.body || selected.summary?.trim();

  function openSource() {
    setSourceFailed(false);
    void window.tigerDuck.openBulletinSource(id).catch(() => setSourceFailed(true));
  }

  return (
    <article>
      <h2>{detail.title}</h2>
      <BulletinMetadata bulletin={detail} rawPublisher={detail.rawPublisher} />
      {body ? <p className="bulletin-body">{body}</p> : <p>這則公告沒有提供內容。</p>}
      {detail.hasSource && (
        <button type="button" className="bulletin-action" onClick={openSource}>
          <ExternalLink size={16} aria-hidden="true" />
          開啟原始公告
        </button>
      )}
      {sourceFailed && <p role="alert">無法開啟原始公告。</p>}
    </article>
  );
}
import { ExternalLink } from "lucide-react";
