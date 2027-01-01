import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import process from "node:process";

function isDocumentation(path) {
  return /^(?:README(?:\.en)?|CODING_STANDARDS|GLOSSARY)\.md$/.test(path) ||
    (path.startsWith("docs/") && path.endsWith(".md")) ||
    // Match the screenshot exception in check-utf8.mjs.
    /^docs\/acceptance\/\d+\/\d+\/(?:before|after)\/[^/]+\.png$/.test(path);
}

function packageScope(path) {
  if (isDocumentation(path)) return undefined;
  if (/^(?:packaging\/(?:windows\.yml|icon\.ico|[^/]+\.nsh)|\.github\/workflows\/windows-installers\.yml|tests\/windows-installer\.ps1)$/.test(path)) {
    return "windows";
  }
  if (/^(?:packaging\/linux\.yml|\.github\/workflows\/linux-appimage\.yml|tests\/linux-appimage\.[^/]+)$/.test(path)) {
    return "linux";
  }
  if (path.startsWith("tests/") &&
    path !== "tests/packaged-updates.mjs" && !path.startsWith("tests/fixtures/")) {
    return undefined;
  }
  return "shared";
}

function verificationRoute(eventName, event) {
  if (eventName === "workflow_dispatch") return { mode: "full", windows: true, linux: true };
  const noPackages = { windows: false, linux: false };
  if (eventName === "push" && event.ref === "refs/heads/main") return { mode: "main", ...noPackages };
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
  if (paths.length > 0 && paths.every(isDocumentation)) return { mode: "docs", ...noPackages };
  if (draft) return { mode: "draft", ...noPackages };
  const scopes = new Set(paths.map(packageScope));
  return {
    mode: "full",
    windows: scopes.has("windows") || scopes.has("shared"),
    linux: scopes.has("linux") || scopes.has("shared"),
  };
}

const event = JSON.parse(readFileSync(0, "utf8"));
const { mode, windows, linux } = verificationRoute(process.argv[2], event);
process.stdout.write(`mode=${mode}\nwindows=${windows}\nlinux=${linux}\n`);
