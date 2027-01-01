import { useEffect, useId, useState } from "react";
import { useLocalization } from "../../../localization";

function formatBytes(bytes: number, locale: string) {
  const units = ["byte", "kilobyte", "megabyte", "gigabyte", "terabyte"];
  let value = bytes;
  let index = 0;
  while (value >= 1000 && index < units.length - 1) {
    value /= 1000;
    index++;
  }
  return new Intl.NumberFormat(locale, {
    style: "unit", unit: units[index], unitDisplay: "short", maximumFractionDigits: 1,
  }).format(value);
}

export function MoodleCacheSettings() {
  const { messages, locale } = useLocalization();
  const heading = useId();
  const [bytes, setBytes] = useState<number>();
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    void window.tigerDuck.getMoodleCacheSize().then(
      size => { if (active) setBytes(size); },
      () => { if (active) setFailed(true); },
    );
    return () => { active = false; };
  }, []);

  async function update() {
    setBusy(true);
    try {
      setBytes(await (failed ? window.tigerDuck.getMoodleCacheSize() : window.tigerDuck.clearMoodleCache()));
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="settings-section" aria-labelledby={heading}>
      <h2 id={heading}>{messages.settings_moodle_files_section}</h2>
      <div className="settings-row">
        <span>{messages.school_mail_cache_size}</span>
        <output>{failed ? "—" : bytes === undefined ? "…" : formatBytes(bytes, locale)}</output>
      </div>
      <div className="settings-row">
        <button type="button" disabled={busy || (!failed && !bytes)} onClick={() => void update()}>
          {failed ? messages.action_retry : messages.school_mail_clear_cache}
        </button>
      </div>
    </section>
  );
}
