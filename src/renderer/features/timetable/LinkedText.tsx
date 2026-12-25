import type { ForumPost } from "../../../shared/course-forums";
import { forgetPendingOpen } from "./forget-pending-open";

/** Moodle text with its links, as an announcement and a post both show it. */
export function LinkedText({ parts }: { parts: NonNullable<ForumPost["parts"]> }) {
  return parts.map((part, index) => part.url
    ? <a key={index} href={part.url} onClick={event => {
      event.preventDefault();
      // Like Mac, following a link means a file still downloading is no longer the one waited for.
      forgetPendingOpen();
      void window.tigerDuck.openBulletinLink(event.currentTarget.href).catch(() => {});
    }}>{part.text}</a> : part.text);
}
