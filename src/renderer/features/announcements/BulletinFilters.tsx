import type { BulletinTaxonomy } from "../../../shared/bulletins";
import { useLocalization } from "../../localization";
import "./bulletin-filters.css";

export interface BulletinFilterSelection {
  orgs: string[];
  tags: string[];
}

const groups = [
  { key: "orgs", label: "bulletin_filter_dept" },
  { key: "tags", label: "bulletin_filter_tag" },
] as const;

export function BulletinFilters({ taxonomy, selection, onChange, onRetry }: {
  taxonomy: BulletinTaxonomy | null | undefined;
  selection: BulletinFilterSelection;
  onChange: (selection: BulletinFilterSelection) => void;
  onRetry: () => void;
}) {
  const { locale, messages } = useLocalization();
  const formatCount = new Intl.NumberFormat(locale);

  return (
    <div className="bulletin-filters">
      {groups.map(({ key, label }) => (
        <details key={key}>
          <summary>{messages[label]}</summary>
          {taxonomy === undefined && <progress aria-label={messages[label]} />}
          {taxonomy === null && (
            <>
              <p role="status">{messages.bulletin_rules_load_failed}</p>
              <button type="button" className="bulletin-action" onClick={onRetry}>
                {messages.action_retry}
              </button>
            </>
          )}
          <div className="bulletin-filter-options">
            {taxonomy?.[key].map((option) => {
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
                  {option.label}
                </label>
              );
            })}
          </div>
          {selection[key].length > 0 && (
            <button
              type="button"
              className="bulletin-action bulletin-filter-clear"
              onClick={() => onChange({ ...selection, [key]: [] })}
            >
              {messages.bulletin_taxonomy_clear_selection.replace("%1$d", () => formatCount.format(selection[key].length))}
            </button>
          )}
        </details>
      ))}
    </div>
  );
}
