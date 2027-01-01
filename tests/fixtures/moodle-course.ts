import type { RequestListener } from "node:http";
import { fakeAssignmentSchool } from "./moodle-assignments";
import { fakeTimetable } from "./timetable";

/**
 * A school with one course, "Networks", that has something on every Moodle page. Bump
 * `state.revision` to change what the pages say, and `state.token` to run the saved token out.
 */
export function fakeMoodleCourse({ language }: { language?: "en" | "zh" } = {}) {
  const roster = fakeTimetable("Networks", { term: "1142", courseNo: "CS200001", language });
  const state = { revision: 1, token: "fixture-webservice-token" };
  const resources = new Set(["core_course_get_courses_by_field", "core_course_get_contents", "gradereport_user_get_grade_items",
    "core_enrol_get_enrolled_users", "mod_forum_get_forums_by_courses", "mod_forum_get_forum_discussions",
    "mod_forum_get_discussion_posts", "mod_forum_view_forum_discussion"]);
  const respond: RequestListener = async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const op = url.searchParams.get("wsfunction") ?? "";
    if (!resources.has(op)) {
      const moodle = fakeAssignmentSchool({ webserviceToken: state.token,
        memberCourses: new Map([[43, [{ id: 1, fullname: `Shared course ${state.revision}` }]]]) });
      return op || url.pathname === "/mobile-result" ? moodle(req, res) : roster(req, res);
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const fields = new URLSearchParams(Buffer.concat(chunks).toString());
    const n = state.revision;
    const json = (value: unknown) => res.end(JSON.stringify(value));
    if (fields.get("wstoken") !== state.token) return json({ errorcode: "invalidtoken" });
    switch (op) {
      case "core_course_get_courses_by_field":
        return json({ courses: [{ id: 3, summary: `Overview ${n}` }] });
      case "core_course_get_contents":
        return json([{ id: 1, name: `Section ${n}`, modules: [{ id: 2, instance: 3, name: "Notes",
          modname: "url", contents: [{ type: "url", fileurl: "https://example.edu/" }] }] }]);
      case "gradereport_user_get_grade_items":
        return json({ usergrades: [{ userid: 42, gradeitems: [{ id: 1, itemtype: "mod", itemname: `Quiz ${n}`,
          gradeformatted: "7", graderaw: 7, grademax: 10 }] }] });
      case "core_enrol_get_enrolled_users":
        return json([{ id: 43, fullname: `Student ${n}`, idnumber: "B00015101", groups: [{ name: `Lab group ${n}` }], roles: [{ shortname: "student" }] }]);
      case "mod_forum_get_forums_by_courses":
        return json([{ id: 1, course: 3, type: "news", numdiscussions: 1 },
          { id: 2, course: 3, name: "Lab forum", type: "general", numdiscussions: 1 },
          { id: 3, course: 3, name: `General ${n}`, type: "general", numdiscussions: 1 }]);
      case "mod_forum_get_discussion_posts":
        return json({ posts: [{ id: 1, subject: "Opening post", message: `Reply body ${n}` }] });
      case "mod_forum_view_forum_discussion":
        return json({ status: true });
      case "mod_forum_get_forum_discussions":
        return json({ discussions: [{ discussion: 9, name: fields.get("forumid") === "1" ? `Bulletin ${n}` : `Discussion ${n}`,
          message: `Article ${n}` }] });
    }
  };
  return { state, respond };
}
