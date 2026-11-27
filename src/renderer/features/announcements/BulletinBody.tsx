import type { ComponentProps } from "react";
import Markdown from "react-markdown";
import { bulletinLinkUrl } from "../../../shared/bulletin-links";

function BulletinLink({ href, children }: ComponentProps<"a">) {
  const url = bulletinLinkUrl(href);
  if (!url) return <span>{children}</span>;
  return (
    <a
      href={url}
      onClick={(event) => {
        event.preventDefault();
        void window.tigerDuck.openBulletinLink(url).catch(() => {});
      }}
    >
      {children}
    </a>
  );
}

/** Renders an untrusted bulletin body as Markdown; raw HTML stays visible text. */
export function BulletinBody({ markdown }: { markdown: string }) {
  return (
    <div className="bulletin-body">
      <Markdown components={{ a: BulletinLink }}>{markdown}</Markdown>
    </div>
  );
}
