import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import process from "node:process";

function isDocumentation(path) {
  return /^(?:README(?:\.en)?|CODING_STANDARDS|GLOSSARY)\.md$/.test(path) ||
    (path.startsWith("docs/") && path.endsWith(".md"));
}

function verificationMode(eventName, event) {
  if (eventName === "workflow_dispatch") return "full";
  if (eventName === "push" && event.ref === "refs/heads/main") return "main";
  if (eventName !== "pull_request" || typeof event.pull_request?.draft !== "boolean") {
    throw new Error("Unsupported CI event");
  }

  const { base, head, draft } = event.pull_request;
  for (const commit of [base.sha, head.sha]) {
    if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error("Expected a full PR commit SHA");
  }
  const paths = execFileSync("git", ["diff", "--no-renames", "--name-only", "-z", `${base.sha}...${head.sha}`, "--"], {
    encoding: "utf8",
  }).split("\0").filter(Boolean);
  if (paths.length > 0 && paths.every(isDocumentation)) return "docs";
  return draft ? "draft" : "full";
}

const event = JSON.parse(readFileSync(0, "utf8"));
process.stdout.write(`mode=${verificationMode(process.argv[2], event)}\n`);
