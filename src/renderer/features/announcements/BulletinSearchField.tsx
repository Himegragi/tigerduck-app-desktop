import { Search } from "lucide-react";
import { useCallback, useState } from "react";
import type { BulletinSummary } from "../../../shared/bulletins";
import { useLocalization } from "../../localization";
import "./bulletin-search.css";

// Like the Mac app, search only filters loaded bulletins by title or summary, ignoring case.
export function useBulletinSearch() {
  const { locale } = useLocalization();
  const [query, setQuery] = useState("");
  const needle = query.trim().toLocaleLowerCase(locale);
  const matches = useCallback(({ title, summary }: BulletinSummary) => needle === "" ||
    [title, summary].some((text) => text?.toLocaleLowerCase(locale).includes(needle)), [locale, needle]);
  return { query, setQuery, active: needle !== "", matches };
}

export function BulletinSearchField({ value, onChange }: {
  value: string;
  onChange: (value: string) => void;
}) {
  const { messages } = useLocalization();
  return (
    <label className="bulletin-search">
      <Search size={16} aria-hidden="true" />
      <input
        type="search"
        value={value}
        placeholder={messages.bulletin_search_prompt}
        aria-label={messages.bulletin_search_prompt}
        onChange={(event) => onChange(event.currentTarget.value)}
      />
    </label>
  );
}
