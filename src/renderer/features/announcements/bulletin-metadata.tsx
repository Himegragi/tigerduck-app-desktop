import type { BulletinSummary } from "../../../shared/bulletins";
import type { Messages, TranslationKey } from "../../../shared/localization.mjs";
import { useLocalization } from "../../localization";

const publisherKeys = new Map<string, TranslationKey>([
  ["academic_affairs", "desktop_bulletin_org_academic_affairs"],
  ["bilingual_office", "desktop_bulletin_org_bilingual_office"],
  ["computer_center", "desktop_bulletin_org_computer_center"],
  ["department", "desktop_bulletin_org_department"],
  ["general_affairs", "desktop_bulletin_org_general_affairs"],
  ["general_education", "desktop_bulletin_org_general_education"],
  ["hr", "desktop_bulletin_org_hr"],
  ["industry_academia", "desktop_bulletin_org_industry_academia"],
  ["international", "desktop_bulletin_org_international"],
  ["language_center", "desktop_bulletin_org_language_center"],
  ["library", "desktop_bulletin_org_library"],
  ["other", "desktop_bulletin_org_other"],
  ["pe", "desktop_bulletin_org_pe"],
  ["research", "desktop_bulletin_org_research"],
  ["safety", "desktop_bulletin_org_safety"],
  ["server", "desktop_bulletin_org_server"],
  ["student_affairs", "desktop_bulletin_org_student_affairs"],
]);

export function localizedBulletinPublisher(id: string | null, messages: Messages) {
  const key = id ? publisherKeys.get(id) : undefined;
  return key ? messages[key] : undefined;
}

export function BulletinMetadata({ bulletin, rawPublisher }: {
  bulletin: BulletinSummary;
  rawPublisher?: string | null;
}) {
  const { locale, messages } = useLocalization();
  const { canonicalOrg, postedAt } = bulletin;
  const publisher = localizedBulletinPublisher(canonicalOrg, messages) ??
    (rawPublisher?.trim() || messages.desktop_bulletins_no_publisher);
  const dateFormatter = new Intl.DateTimeFormat(locale, {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "numeric",
    day: "numeric",
  });

  return (
    <span className="bulletin-metadata">
      <span>{publisher}</span>
      {postedAt
        ? <time dateTime={postedAt}>{dateFormatter.format(new Date(postedAt))}</time>
        : <span>{messages.desktop_bulletins_no_date}</span>}
    </span>
  );
}
