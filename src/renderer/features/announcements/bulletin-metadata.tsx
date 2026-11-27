import type { BulletinSummary } from "../../../shared/bulletins";
import { useLocalization } from "../../localization";

export function BulletinMetadata({ bulletin, publisherLabels, showTime = false }: {
  bulletin: BulletinSummary;
  publisherLabels: ReadonlyMap<string, string>;
  showTime?: boolean;
}) {
  const { locale } = useLocalization();
  const { canonicalOrg, postedAt } = bulletin;
  if (!canonicalOrg && !postedAt) return null;

  const dateFormatter = new Intl.DateTimeFormat(locale, showTime
    ? { timeZone: "Asia/Taipei", dateStyle: "medium", timeStyle: "short" }
    : { timeZone: "Asia/Taipei", year: "numeric", month: "numeric", day: "numeric" });

  return (
    <span className="bulletin-metadata">
      {canonicalOrg && <span>{publisherLabels.get(canonicalOrg) ?? canonicalOrg}</span>}
      {postedAt && <time dateTime={postedAt}>{dateFormatter.format(new Date(postedAt))}</time>}
    </span>
  );
}
