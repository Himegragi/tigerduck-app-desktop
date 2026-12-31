import { parseFragment, type DefaultTreeAdapterTypes } from "parse5";
import { bulletinLinkUrl } from "../shared/bulletin-links";
import type { CourseForum, ForumDiscussion, ForumPost } from "../shared/course-forums";
import type { MoodleFile } from "../shared/course-materials";
import { AssignmentMoodleClient, AssignmentRequestError, record } from "./assignments/assignment-http";
import { bodyParts } from "./course-announcements";
import { moodleFile, savedFiles } from "./course-materials";
import { moodleLinkUrl, moodlePersonName, plain, savedLinks } from "./moodle-text";
import { moodleOrigin } from "./school/school-http";

/** Like Mac's links: a message's images are links too, and none keeps a token or asks for one. */
function postLink(element: DefaultTreeAdapterTypes.Element) {
  const image = element.tagName === "img";
  if (!image && element.tagName !== "a") return;
  const value = (name: string) => element.attrs.find(attribute => attribute.name === name)?.value;
  const written = value(image ? "src" : "href");
  const url = written ? URL.parse(written, moodleOrigin) : null;
  if (!url) return;
  const href = bulletinLinkUrl(moodleLinkUrl(url).href);
  if (!href) return;
  if (!image) return { url: href };
  const name = url.pathname.split("/").pop()!;
  let decoded = name;
  try { decoded = decodeURIComponent(name); } catch { /* shown as written */ }
  return { text: value("alt")?.trim() || decoded || href, url: href };
}

function message(value: unknown) {
  const parts = typeof value === "string" ? bodyParts(parseFragment(value), postLink) : [];
  // The breaks after the last paragraph would show as empty lines.
  while (parts.length && !parts[parts.length - 1].url && !parts[parts.length - 1].text.trim()) parts.pop();
  const last = parts[parts.length - 1];
  if (last && !last.url) parts[parts.length - 1] = { text: last.text.trimEnd() };
  return parts;
}

const time = (seconds: unknown) => typeof seconds === "number" && seconds > 0 ? seconds * 1000 : null;

const attached = (files: unknown) => Array.isArray(files) ? files.flatMap(value => {
  const file = record(value);
  // Moodle's file exporter names the link `url`; `external_files` names it `fileurl`.
  return moodleFile({ ...file, fileurl: file.url ?? file.fileurl });
}) : [];

export async function courseForums(client: AssignmentMoodleClient, courseId: number): Promise<CourseForum[]> {
  const rows = await client.call("mod_forum_get_forums_by_courses", { "courseids[0]": String(courseId) });
  if (!Array.isArray(rows)) throw new AssignmentRequestError();
  return rows.map(record).flatMap(row => {
    if (row.course !== courseId || row.type === "news" || typeof row.numdiscussions !== "number" ||
        row.numdiscussions <= 0 || typeof row.id !== "number") return [];
    return [{ id: row.id, name: plain(row.name), intro: plain(row.intro), count: row.numdiscussions,
      unread: Number(row.unreadpostscount) > 0 }];
  });
}

export async function forumDiscussions(client: AssignmentMoodleClient, forumId: number): Promise<ForumDiscussion[]> {
  const result = record(await client.call("mod_forum_get_forum_discussions", {
    forumid: String(forumId), moodlewssettingfilter: "true",
  }));
  if (!Array.isArray(result.discussions)) throw new AssignmentRequestError();
  return result.discussions.map(item => {
    const row = record(item);
    if (typeof row.discussion !== "number") throw new AssignmentRequestError();
    return { id: row.discussion, title: plain(row.name), preview: plain(row.message), author: moodlePersonName(plain(row.userfullname)).name,
      pinned: row.pinned === true, unread: Number(row.numunread) > 0, replies: Number(row.numreplies) || 0,
      modified: time(row.timemodified), parts: message(row.message), created: time(row.created), attachments: attached(row.attachments) };
  });
}

export async function discussionPosts(client: AssignmentMoodleClient, discussionId: number): Promise<ForumPost[]> {
  const result = record(await client.call("mod_forum_get_discussion_posts", {
    discussionid: String(discussionId), sortby: "created", sortdirection: "ASC", moodlewssettingfilter: "true",
  }));
  if (!Array.isArray(result.posts)) throw new AssignmentRequestError();
  return result.posts.map(value => {
    const post = record(value);
    if (typeof post.id !== "number") throw new AssignmentRequestError();
    return {
      id: post.id,
      parentId: post.hasparent !== false && typeof post.parentid === "number" && post.parentid > 0 ? post.parentid : null,
      subject: plain(post.subject),
      author: post.author ? moodlePersonName(plain(record(post.author).fullname)).name : "",
      body: plain(post.message),
      created: time(post.timecreated),
      // A deleted post says only that it was.
      ...post.isdeleted !== true && { parts: message(post.message), attachments: attached(post.attachments) },
    };
  });
}

export async function markDiscussionViewed(client: AssignmentMoodleClient, discussionId: number) {
  const result = record(await client.call("mod_forum_view_forum_discussion", { discussionid: String(discussionId) }));
  if (result.status !== true) throw new AssignmentRequestError();
}

/** Discussions or posts as saved by any version, named and linked as they are read now. */
export function savedMessages<T extends { author?: string; parts?: { text: string; url?: string }[];
  attachments?: MoodleFile[] }>(rows: T[]) {
  return rows.map(row => ({ ...row, ...row.author && { author: moodlePersonName(row.author).name },
    ...row.parts && { parts: savedLinks(row.parts) },
    ...row.attachments && { attachments: savedFiles(row.attachments) } }));
}
