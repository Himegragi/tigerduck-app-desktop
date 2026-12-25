import type { ComponentProps } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { bulletinLinkUrl } from "../../../shared/bulletin-links";
import "./bulletin-body.css";

/**
 * Same clean-up as the Mac app's `BulletinBodyRenderer.normalize`: unify list markers and
 * add a space where `**` touching full-width punctuation would fail CommonMark's flanking rules.
 */
function normalize(source: string) {
  return source
    .replace(/^(\s*)[*+]\s+/gm, "$1- ")
    .replace(/\*\*([^*\n]+)\*\*([、。，．：；！？」』）])/g, "**$1** $2")
    .replace(/\*\*([^*\n]*?[、。，．：；！？])\*\*(\S)/g, "**$1** $2")
    .replace(/([「『（])\*\*([^*\n]+)\*\*/g, "$1 **$2**");
}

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

// The renderer may not load remote content, so an image shows its description instead.
function BulletinImage({ alt }: ComponentProps<"img">) {
  return alt ? <span>{alt}</span> : null;
}

const components: Components = { a: BulletinLink, img: BulletinImage };

/** Renders an untrusted bulletin body as Markdown; raw HTML stays visible text. */
export function BulletinBody({ markdown }: { markdown: string }) {
  return (
    <div className="bulletin-body">
      <Markdown remarkPlugins={[remarkGfm]} components={components}>{normalize(markdown)}</Markdown>
    </div>
  );
}
