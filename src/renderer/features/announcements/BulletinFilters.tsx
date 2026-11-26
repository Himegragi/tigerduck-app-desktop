import { useEffect, useState } from "react";
import type { BulletinTaxonomy } from "../../../shared/bulletins";
import { useLocalization } from "../../localization";
import { localizedBulletinPublisher } from "./bulletin-metadata";
import "./bulletin-filters.css";

export interface BulletinFilterSelection {
  orgs: string[];
  tags: string[];
}

const groups = [
  { key: "orgs", label: "bulletin_filter_dept" },
  { key: "tags", label: "bulletin_filter_tag" },
] as const;

export function BulletinFilters({ selection, onChange }: {
  selection: BulletinFilterSelection;
  onChange: (selection: BulletinFilterSelection) => void;
}) {
  const { locale, messages } = useLocalization();
  const [taxonomy, setTaxonomy] = useState<BulletinTaxonomy | null>();
  const [attempt, setAttempt] = useState(0);
  const selectedCount = selection.orgs.length + selection.tags.length;

  useEffect(() => {
    let active = true;
    void window.tigerDuck.getBulletinTaxonomy().then((result) => {
      if (active) setTaxonomy(result);
    }, () => {
      if (active) setTaxonomy(null);
    });
    return () => { active = false; };
  }, [attempt]);

  return (
    <details className="bulletin-filters">
      <summary>{selectedCount > 0
        ? messages.desktop_bulletins_filter_count.replace("{count}", new Intl.NumberFormat(locale).format(selectedCount))
        : messages.desktop_bulletins_filter}</summary>
      {taxonomy === null && (
        <>
          <p role="status">{messages.desktop_bulletins_filter_load_failed}</p>
          <button
            type="button"
            className="bulletin-action"
            onClick={() => {
              setTaxonomy(undefined);
              setAttempt((previous) => previous + 1);
            }}
          >
            {messages.desktop_bulletins_filter_retry}
          </button>
        </>
      )}
      {taxonomy === undefined && <p role="status">{messages.desktop_bulletins_filter_loading}</p>}
      {taxonomy && groups.map(({ key, label }) => (
        <fieldset key={key}>
          <legend>{messages[label]}</legend>
          <div className="bulletin-filter-options">
            {taxonomy[key].map((option) => {
              const chosen = selection[key];
              return (
                <label key={option.id}>
                  <input
                    type="checkbox"
                    checked={chosen.includes(option.id)}
                    onChange={(event) => onChange({
                      ...selection,
                      [key]: event.currentTarget.checked
                        ? [...chosen, option.id]
                        : chosen.filter((id) => id !== option.id),
                    })}
                  />
                  {(key === "orgs" && localizedBulletinPublisher(option.id, messages)) || option.label}
                </label>
              );
            })}
          </div>
        </fieldset>
      ))}
      {taxonomy && (
        <button
          type="button"
          className="bulletin-action bulletin-filter-clear"
          disabled={selectedCount === 0}
          onClick={() => onChange({ orgs: [], tags: [] })}
        >
          {messages.desktop_bulletins_filter_clear}
        </button>
      )}
    </details>
  );
}
