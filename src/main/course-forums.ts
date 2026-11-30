import { parseFragment } from "parse5";
import type { CourseForum, ForumDiscussion, ForumPost } from "../shared/course-forums";
import { AssignmentMoodleClient, AssignmentRequestError, record } from "./assignments/assignment-http";
import { moodlePersonName } from "./course-members";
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
    return { id: row.discussion, title: plain(row.name), preview: plain(row.message), author: moodlePersonName(plain(row.userfullname)).name,
      pinned: row.pinned === true, unread: Number(row.numunread) > 0, replies: Number(row.numreplies) || 0 };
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
      author: post.author ? plain(record(post.author).fullname) : "",
      body: plain(post.message),
    };
  });
}

export async function markDiscussionViewed(client: AssignmentMoodleClient, discussionId: number) {
  const result = record(await client.call("mod_forum_view_forum_discussion", { discussionid: String(discussionId) }));
  if (result.status !== true) throw new AssignmentRequestError();
}
