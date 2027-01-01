import { SquareArrowUpRight } from "lucide-react";
import { useEffect, useId, useState, type ComponentProps } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import type { LicenseCatalog, LicensedPackage, LicenseText } from "../../../shared/licenses";
import { useMessages } from "../../localization";
import "./licenses-window.css";

const listItem = /^([-*•]|\(?[0-9a-zA-Z]{1,3}[.)])\s/;

/**
 * Mac's LicenseCatalog.reflow: joins the hard-wrapped lines of a plain-text licence so it fills
 * the window, keeping paragraphs and list items on lines of their own.
 */
function reflow(text: string) {
  return text
    .replace(/\r\n/g, "\n")
    .trim()
    .split(/\n\s*\n/)
    .map((paragraph) =>
      paragraph
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line !== "")
        .reduce<string[]>((lines, line) => {
          if (lines.length === 0 || listItem.test(line)) lines.push(line);
          else lines[lines.length - 1] += ` ${line}`;
          return lines;
        }, [])
        .join("\n"))
    .join("\n\n");
}

// A licence's links stay text: the list opens only the website the build recorded for a package.
function LinkText({ children }: ComponentProps<"a">) {
  return <span>{children}</span>;
}

const markdownComponents: Components = { a: LinkText, img: () => null };

function LicenseFile({ file }: { file: LicenseText }) {
  return (
    <>
      <h3>{file.file}</h3>
      {file.file.toLowerCase().endsWith(".md")
        ? <div className="license-markdown"><Markdown remarkPlugins={[remarkGfm]} components={markdownComponents}>{file.text}</Markdown></div>
        : <div className="license-text">{reflow(file.text)}</div>}
    </>
  );
}

function PackageDetail({ item }: { item: LicensedPackage }) {
  const messages = useMessages();
  return (
    <>
      <header className="license-heading">
        <h2>{item.name}</h2>
        <p>{[item.version, item.license].filter(Boolean).join(" · ")}</p>
      </header>
      {item.note && <p>{item.note}</p>}
      {item.copyright.map((line) => <p key={line}>{line}</p>)}
      {item.url && (
        <button
          type="button"
          className="license-website"
          onClick={() => void window.tigerDuck.openLicenseWebsite(item.identity).catch(() => {})}
        >
          {messages.settings_licenses_website}
          <SquareArrowUpRight size={13} aria-hidden="true" />
        </button>
      )}
      {item.texts.map((file) => <LicenseFile key={file.file} file={file} />)}
    </>
  );
}

function PackageList({ items, selected, onSelect, labelledBy }: {
  items: LicensedPackage[];
  selected?: string;
  onSelect: (identity: string) => void;
  labelledBy?: string;
}) {
  return (
    <ul aria-labelledby={labelledBy}>
      {items.map((item) => (
        <li key={item.identity}>
          <button
            type="button"
            aria-current={item.identity === selected ? "true" : undefined}
            onClick={() => onSelect(item.identity)}
          >
            <span>{item.name}</span>
            <span className="license-row-caption">{item.license}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Mac's licences window (MacLicensesView): the shipped packages on the left, the chosen one's licence on the right. */
export function LicensesWindow() {
  const messages = useMessages();
  const thirdPartyHeading = useId();
  const [catalog, setCatalog] = useState<LicenseCatalog | "unavailable">();
  const [selected, setSelected] = useState<string>();
  const title = messages.settings_open_source_licenses;

  useEffect(() => {
    document.title = title;
  }, [title]);

  useEffect(() => {
    void window.tigerDuck.getLicenses().then(setCatalog, () => setCatalog("unavailable"));
  }, []);

  if (catalog === undefined) return null;
  if (catalog === "unavailable") {
    return <p className="licenses-unavailable">{messages.settings_licenses_unavailable}</p>;
  }

  const firstParty = catalog.packages.filter((item) => item.firstParty);
  const thirdParty = catalog.packages.filter((item) => !item.firstParty);
  // Mac starts on the app's own licence; the desktop list has none, so it starts on the first entry.
  const shown = catalog.packages.find(({ identity }) => identity === selected) ?? [...firstParty, ...thirdParty][0];

  return (
    <div className="licenses-window">
      <nav className="licenses-list" aria-label={title}>
        <PackageList items={firstParty} selected={shown?.identity} onSelect={setSelected} />
        <h2 id={thirdPartyHeading}>{messages.settings_licenses_section_third_party}</h2>
        <PackageList items={thirdParty} selected={shown?.identity} onSelect={setSelected} labelledBy={thirdPartyHeading} />
      </nav>
      <article className="license-detail" key={shown?.identity}>
        {shown && <PackageDetail item={shown} />}
      </article>
    </div>
  );
}
