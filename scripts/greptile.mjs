import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import { URL } from "node:url";
import console from "node:console";

class ServiceError extends Error {}

function trustedReview(review, env) {
  return review?.changeType === "MERGE_REQUEST" &&
    review.repositoryId === env.GREPTILE_REPOSITORY_ID &&
    review.mergeRequestKey === env.PR_NUMBER &&
    typeof review.id === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(review.id) &&
    typeof review.headCommitKey === "string" && /^[0-9a-f]{40}$/.test(review.headCommitKey) &&
    typeof review.createdAt === "string" && Number.isFinite(Date.parse(review.createdAt)) &&
    new Date(review.createdAt).toISOString() === review.createdAt;
}

export async function runGate(env, request = globalThis.fetch, wait = delay, attempts = 21) {
  const repo = env.GITHUB_REPOSITORY;
  const number = env.PR_NUMBER;
  if (!/^[1-9]\d*$/.test(number) || !/^[\w.-]+\/[\w.-]+$/.test(repo) || !env.GITHUB_TOKEN) {
    throw new Error("Invalid GitHub configuration");
  }
  const github = "https://api.github.com/repos/" + repo;

  async function api(url, token, body) {
    const response = await request(url, {
      method: body ? "POST" : "GET",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: body && JSON.stringify(body),
      redirect: "error", signal: globalThis.AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new ServiceError(new URL(url).hostname + " HTTP " + response.status);
    return response.json();
  }

  const readPR = () => api(github + "/pulls/" + number, env.GITHUB_TOKEN);
  const pr = await readPR();
  const sha = pr.head?.sha;
  if (pr.number !== Number(number) || typeof sha !== "string" || !/^[0-9a-f]{40}$/.test(sha)) {
    throw new Error("Invalid GitHub PR identity");
  }
  async function publish(state, description) {
    console.log(`PR #${number} ${sha} Greptile ${state} — ${description}`);
    await api(github + "/statuses/" + sha, env.GITHUB_TOKEN, {
      state, description: description.slice(0, 140), context: "Greptile 5/5",
      target_url: `https://github.com/${repo}/actions/runs/${env.GITHUB_RUN_ID}`,
    });
    return state === "success";
  }

  if (pr.state !== "open" || pr.draft !== false) return publish("failure", "PR is not ready for review");
  await publish("pending", "Checking the latest review");
  if (!env.GREPTILE_API_KEY) return publish("failure", "Missing GREPTILE_API_KEY");
  if (!env.GREPTILE_REPOSITORY_ID) return publish("failure", "Missing GREPTILE_REPOSITORY_ID");
  let result;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    result = await scoreReview(env, sha, api).catch(error => ({
      reason: error instanceof ServiceError ? error.message : "Cannot read Greptile response",
    }));
    if (!result.waiting || attempt === attempts) break;
    console.log(result.reason + ". Checking again in 30 seconds.");
    await wait(30000);
  }
  if (result.passed) {
    // GitHub commit statuses are visible on every PR with this head SHA.
    let owners = 0;
    for (let page = 1; ; page++) {
      const open = await api(`${github}/pulls?state=open&per_page=100&page=${page}`, env.GITHUB_TOKEN);
      if (!Array.isArray(open)) throw new Error("Cannot verify open PRs");
      for (const pull of open) {
        if (pull.head.sha !== sha) continue;
        if (pull.number !== pr.number) return publish("failure", "Head commit shared by multiple open PRs");
        owners++;
      }
      if (open.length < 100) break;
    }
    const current = await readPR();
    if (owners !== 1 || current.number !== pr.number || current.head?.sha !== sha ||
        current.draft !== false || current.state !== "open") {
      return publish("failure", "PR changed during review lookup");
    }
  }
  return publish(result.passed ? "success" : "failure", result.reason);
}

async function scoreReview(env, sha, api) {
  const url = new URL("https://api.greptile.com/v1/code-reviews");
  url.searchParams.set("remoteUrl", `https://github.com/${env.GITHUB_REPOSITORY}.git`);
  url.searchParams.set("mergeRequestKey", env.PR_NUMBER);
  url.searchParams.set("pageSize", "100");
  const matches = [];
  const cursors = new Set();
  while (true) {
    const { items, nextCursor } = await api(url, env.GREPTILE_API_KEY);
    if (!Array.isArray(items) || !items.every(r => trustedReview(r, env))) {
      return { reason: "Invalid review identity or repository/PR mismatch" };
    }
    matches.push(...items.filter(r => r.headCommitKey === sha));
    if (nextCursor === null) break;
    if (!nextCursor || typeof nextCursor !== "string" || cursors.has(nextCursor)) {
      return { reason: "Incomplete review history" };
    }
    cursors.add(nextCursor);
    url.searchParams.set("cursor", nextCursor);
  }
  // Delivery and completion order can differ from the order of review requests.
  const [review, previous] = matches.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  if (!review) return { waiting: true, reason: "No review for this commit" };
  if (review.createdAt === previous?.createdAt) return { reason: "Ambiguous latest review" };
  if (review.status !== "COMPLETED") {
    const code = value => typeof value === "string" && /^[A-Z_]{1,40}$/.test(value) ? value : "UNKNOWN";
    const detail = review.status === "SKIPPED" ? " " + code(review.skipReason) : "";
    const waiting = ["PENDING", "REVIEWING_FILES", "GENERATING_SUMMARY"].includes(review.status);
    return { waiting, reason: `${code(review.status)}${detail} review ${review.id}` };
  }
  const score = review.result?.confidenceScore;
  if (!Number.isInteger(score) || score < 0 || score > 5) {
    return { reason: "Missing or invalid score for review " + review.id };
  }
  return { passed: score === 5, reason: `${score}/5 review ${review.id}` };
}

if (import.meta.main) {
  if (!await runGate(process.env)) process.exitCode = 1;
}
