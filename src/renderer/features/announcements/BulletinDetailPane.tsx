import { useEffect, useState } from "react";
import type { BulletinDetail, BulletinSummary } from "../../../shared/bulletins";
import { BulletinMetadata } from "./bulletin-metadata";

export function BulletinDetailPane({ selected }: { selected: BulletinSummary }) {
  const [detail, setDetail] = useState<BulletinDetail>();
  const [failed, setFailed] = useState(false);
  const { id } = selected;

  useEffect(() => {
    let active = true;
    void window.tigerDuck.getBulletin(id).then((result) => {
      if (active) setDetail(result);
    }, () => {
      if (active) setFailed(true);
    });
    return () => { active = false; };
  }, [id]);

  if (failed) return <p role="alert">無法載入公告內容。</p>;
  if (!detail) return <p role="status">正在載入公告內容…</p>;

  const body = detail.body || selected.summary?.trim();
  return (
    <article>
      <h2>{detail.title}</h2>
      <BulletinMetadata bulletin={detail} rawPublisher={detail.rawPublisher} />
      {body ? <p className="bulletin-body">{body}</p> : <p>這則公告沒有提供內容。</p>}
    </article>
  );
}
