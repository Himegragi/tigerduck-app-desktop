import assert from "node:assert/strict";
import test from "node:test";
import { URL } from "node:url";
import { runGate } from "./greptile.mjs";

const { Response } = globalThis;
const sha = "a".repeat(40);
const repo = "example/desktop";
const github = "https://api.github.com/repos/" + repo;
const env = {
  GITHUB_REPOSITORY: repo, GITHUB_TOKEN: "github-token", GITHUB_RUN_ID: "99",
  PR_NUMBER: "42", GREPTILE_API_KEY: "review-token", GREPTILE_REPOSITORY_ID: "123",
};
const review = {
  id: "00000000-0000-4000-8000-000000000001", repositoryId: "123",
  changeType: "MERGE_REQUEST", mergeRequestKey: "42", headCommitKey: sha,
  createdAt: "2026-02-05T11:00:00.000Z", status: "COMPLETED", result: { confidenceScore: 5 },
};

async function check(items, { nextPage, config, httpStatus = 200, update = {}, later = [], otherPRs = [] } = {}) {
  const statuses = [];
  const passed = await runGate({ ...env, ...config }, async (url, options) => {
    assert.equal(options.redirect, "error");
    if (String(url) === github + "/pulls/42") {
      assert.equal(options.headers.Authorization, "Bearer github-token");
      return Response.json({
        state: "open", number: 42, draft: false, head: { sha },
        ...(statuses.length ? update : {}),
      });
    }
    if (String(url) === github + "/statuses/" + sha) {
      assert.equal(options.headers.Authorization, "Bearer github-token");
      assert.equal(options.method, "POST");
      statuses.push(JSON.parse(options.body));
      return Response.json({}, { status: 201 });
    }
    if (String(url).startsWith(github + "/pulls?")) {
      const page = Number(new URL(url).searchParams.get("page"));
      const open = [{ number: 42, head: { sha } }, ...otherPRs];
      return Response.json(open.slice((page - 1) * 100, page * 100));
    }
    const request = new URL(url);
    assert.equal(options.headers.Authorization, "Bearer review-token");
    assert.equal(request.origin + request.pathname, "https://api.greptile.com/v1/code-reviews");
    assert.equal(request.searchParams.get("remoteUrl"), "https://github.com/example/desktop.git");
    assert.equal(request.searchParams.get("mergeRequestKey"), "42");
    assert.equal(request.searchParams.has("status"), false);
    if (request.searchParams.get("cursor") === "next") {
      return Response.json({ items: nextPage, nextCursor: null });
    }
    return Response.json({ items, nextCursor: nextPage ? "next" : null }, { status: httpStatus });
  }, async () => {
    items = later.shift();
  }, 1 + later.length);
  return { passed, statuses };
}

test("publish a traceable Greptile 5/5 only on the current PR commit", async () => {
  const { passed, statuses } = await check([review]);
  assert.deepEqual(statuses.map(s => s.state), ["pending", "success"]);
  assert.ok(passed);
  assert.ok(statuses.every(s => s.context === "Greptile 5/5"));
  assert.equal(statuses[1].target_url, "https://github.com/example/desktop/actions/runs/99");
  assert.ok(statuses[1].description.includes("5/5"));
  assert.ok(statuses[1].description.includes(review.id));
});

test("a score must come from this repository and PR with a valid review identity", async () => {
  for (const change of [
    { repositoryId: "456" }, { mergeRequestKey: "43" }, { changeType: "DIFF" },
    { id: null }, { id: "\n::warning::spoof" }, { createdAt: null }, { headCommitKey: sha.slice(0, 7) },
  ]) {
    const { passed, statuses } = await check([{ ...review, ...change }]);
    assert.equal(passed, false, JSON.stringify(change));
    assert.equal(statuses.at(-1).state, "failure");
  }
});

test("latest attempt by creation time wins across pages, late delivery and re-review", async () => {
  const old = { ...review, headCommitKey: "b".repeat(40), id: "previous-head" };
  const newer = { ...review, id: "recheck", createdAt: "2026-02-05T11:01:00.000Z" };
  const low = { ...newer, result: { confidenceScore: 4 } };
  const recovered = { ...review, id: "fixed", createdAt: "2026-02-05T11:02:00.000Z" };
  for (const [items, nextPage, expected] of [
    [[old], undefined, false],
    [[review, low], undefined, false],
    [[low, review], undefined, false],
    [[{ ...newer, status: "PENDING" }, review], undefined, false],
    [[review], [low], false],
    [[review, { ...low, createdAt: review.createdAt }], undefined, false],
    [[old], [recovered, low], true],
    [[low, recovered, { ...old, result: { confidenceScore: 1 } }], undefined, true],
  ]) {
    const { passed, statuses } = await check(items, { nextPage });
    assert.equal(passed, expected, JSON.stringify(items));
    assert.equal(statuses.at(-1).state, expected ? "success" : "failure");
    if (expected) assert.match(statuses.at(-1).description, /fixed/);
  }
});

test("explain incomplete, skipped, unscored, malformed and unavailable reviews without leaking input", async () => {
  for (const [items, options, reason] of [
    [[], {}, /No review/],
    [[{ ...review, status: "REVIEWING_FILES" }], {}, /REVIEWING_FILES/],
    [[{ ...review, status: "SKIPPED", skipReason: "NO_REVIEWABLE_FILES" }], {}, /SKIPPED.*NO_REVIEWABLE_FILES/],
    [[{ ...review, status: "FAILED" }], {}, /FAILED/],
    [[{ ...review, result: {} }], {}, /Missing.*score/],
    [[{ ...review, result: { confidenceScore: "5" } }], {}, /invalid score/],
    [[{ ...review, result: { confidenceScore: "5\n::error::spoof" } }], {}, /invalid score/],
    [[{ ...review, result: { confidenceScore: 4 } }], {}, /4\/5/],
    [[review], { httpStatus: 503 }, /HTTP 503/],
    [[review], { config: { GREPTILE_API_KEY: "" } }, /GREPTILE_API_KEY/],
    [[review], { config: { GREPTILE_REPOSITORY_ID: "" } }, /GREPTILE_REPOSITORY_ID/],
  ]) {
    const { passed, statuses } = await check(items, options);
    assert.equal(passed, false);
    assert.equal(statuses.at(-1).state, "failure");
    assert.match(statuses.at(-1).description, reason);
    assert.doesNotMatch(statuses.at(-1).description, /spoof|token/);
  }
});

test("a push, draft conversion or close during the lookup prevents publishing success", async () => {
  for (const update of [{ head: { sha: "c".repeat(40) } }, { draft: true }, { state: "closed" }, { number: 999 }]) {
    const { passed, statuses } = await check([review], { update });
    assert.equal(passed, false);
    assert.deepEqual(statuses.map(s => s.state), ["pending", "failure"]);
    assert.match(statuses.at(-1).description, /changed/);
  }
});

test("wait for the review to arrive and finish, blocking if it never completes", async () => {
  const pending = [{ ...review, result: null, status: "PENDING" }];
  const success = await check([], { later: [pending, pending, [review]] });
  assert.deepEqual(success.statuses.map(s => s.state), ["pending", "success"]);
  const stalled = await check([], { later: [pending, pending] });
  assert.deepEqual(stalled.statuses.map(s => s.state), ["pending", "failure"]);
  assert.match(stalled.statuses.at(-1).description, /PENDING/);
});

test("a commit status cannot carry a 5/5 over to another open PR sharing the SHA", async () => {
  const otherPRs = Array.from({ length: 99 }, (_, i) => ({ number: 100 + i, head: { sha: "d".repeat(40) } }));
  assert.ok((await check([review], { otherPRs })).passed);
  otherPRs.push({ number: 7, head: { sha } });
  const result = await check([review], { otherPRs });
  assert.equal(result.passed, false);
  assert.match(result.statuses.at(-1).description, /shared/);
});
