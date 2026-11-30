import { bulletinLinkUrl } from "../shared/bulletin-links";
import { moodleOrigin } from "./school/school-http";
import { parseFragment, type DefaultTreeAdapterTypes } from "parse5";
import type { CourseAnnouncement } from "../shared/course-announcements";
import { moodleFile } from "./course-materials";
import { AssignmentMoodleClient, AssignmentRequestError, record } from "./assignments/assignment-http";

function bodyParts(node: DefaultTreeAdapterTypes.Node): { text: string; url?: string }[] {
  if ("value" in node) return [{ text: node.value }];
  if (!("childNodes" in node)) return [];
  const tag = "tagName" in node ? node.tagName : "";
  if (tag === "style" || tag === "script") return [];
  const contents = node.childNodes.flatMap(bodyParts);
  if (tag === "a" && "attrs" in node) {
    const href = node.attrs.find(attribute => attribute.name === "href")?.value;
    const url = href && URL.canParse(href, moodleOrigin) && bulletinLinkUrl(new URL(href, moodleOrigin).href);
    if (url) return [{ text: contents.map(part => part.text).join("") || url, url }];
  }
  return ["p", "div", "br", "li", "tr"].includes(tag) ? [...contents, { text: "\n" }] : contents;
}

export async function newsForum(client: AssignmentMoodleClient, courseId: number) {
  const forums = await client.call("mod_forum_get_forums_by_courses", { "courseids[0]": String(courseId) });
  if (!Array.isArray(forums)) throw new AssignmentRequestError();
  const news = forums.map(record).find(forum => forum.course === courseId && forum.type === "news");
  if (!news) return;
  if (typeof news.numdiscussions !== "number" || !Number.isSafeInteger(news.numdiscussions) || news.numdiscussions < 0)
    throw new AssignmentRequestError();
  if (news.numdiscussions === 0) return;
  if (typeof news.id !== "number" || !Number.isSafeInteger(news.id)) throw new AssignmentRequestError();
  return { id: news.id, count: news.numdiscussions, unread: Number(news.unreadpostscount) || 0 };
}

export async function announcements(client: AssignmentMoodleClient, forumId: number): Promise<CourseAnnouncement[]> {
  const { discussions } = record(await client.call("mod_forum_get_forum_discussions", {
    forumid: String(forumId), perpage: "0", moodlewssettingfilter: "true",
  }));
  if (!Array.isArray(discussions)) throw new AssignmentRequestError();
  return discussions.map(value => {
    const { discussion, name, message, userfullname, created, numreplies, numunread, attachments } = record(value);
    if (typeof discussion !== "number" || typeof name !== "string" || typeof message !== "string") {
      throw new AssignmentRequestError();
    }
    const parts = bodyParts(parseFragment(message));
    return {
      id: discussion, title: bodyParts(parseFragment(name)).map(part => part.text).join("").trim(),
      body: parts.map(part => part.text).join("").trim(), parts,
      attachments: Array.isArray(attachments) ? attachments.flatMap(moodleFile) : [],
      replies: typeof numreplies === "number" && Number.isSafeInteger(numreplies) && numreplies >= 0 ? numreplies : undefined,
      author: typeof userfullname === "string" ? userfullname : "",
      created: typeof created === "number" ? created * 1000 : null, unread: Number(numunread) || 0,
    };
  });
}
