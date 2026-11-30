import { parseFragment } from "parse5";
import type { CourseForum, ForumDiscussion } from "../shared/course-forums";
import { AssignmentMoodleClient, AssignmentRequestError, record } from "./assignments/assignment-http";
import { textContent } from "./timetable/course-selection";

function plain(value: unknown) {
  return typeof value === "string" ? textContent(parseFragment(value)).trim() : "";
}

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
    return { id: row.discussion, title: plain(row.name), preview: plain(row.message),
      pinned: row.pinned === true, unread: Number(row.numunread) > 0, replies: Number(row.numreplies) || 0 };
  });
}
