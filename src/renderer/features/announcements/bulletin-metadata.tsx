import type { BulletinSummary } from "../../../shared/bulletins";

const publisherLabels = new Map([
  ["department", "系院所"],
  ["academic_affairs", "教務處"],
  ["student_affairs", "學務處"],
  ["computer_center", "電算中心"],
  ["language_center", "語言中心"],
  ["bilingual_office", "雙語辦公室"],
  ["general_education", "通識中心"],
  ["general_affairs", "總務處"],
  ["hr", "人事室"],
  ["library", "圖書館"],
  ["pe", "體育室"],
  ["research", "研發處"],
  ["industry_academia", "產學處"],
  ["international", "國際處"],
  ["safety", "安全"],
  ["other", "其他"],
  ["server", "伺服器"],
]);

const dateFormatter = new Intl.DateTimeFormat("zh-TW", {
  timeZone: "Asia/Taipei",
  year: "numeric",
  month: "numeric",
  day: "numeric",
});

export function BulletinMetadata({ bulletin, rawPublisher }: {
  bulletin: BulletinSummary;
  rawPublisher?: string | null;
}) {
  const { canonicalOrg, postedAt } = bulletin;
  return (
    <span className="bulletin-metadata">
      <span>{publisherLabels.get(canonicalOrg ?? "") ?? (rawPublisher?.trim() || "發布單位未提供")}</span>
      {postedAt ? <time dateTime={postedAt}>{dateFormatter.format(new Date(postedAt))}</time> : <span>日期未提供</span>}
    </span>
  );
}
