import { createHash } from "node:crypto";
import { appendFileSync, existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";

function category(message = "") {
  if (/worker process exited unexpectedly/i.test(message)) return "worker-exit";
  if (/\b(timeout|TimeoutError|timed out|ETIMEDOUT)\b/i.test(message)) return "timeout";
  if (/\b(ENOENT|EACCES|EPERM|ENOSPC|EBUSY)\b/.test(message)) return "filesystem";
  if (/\b(ECONNREFUSED|ECONNRESET|ENOTFOUND|EADDRINUSE)\b/.test(message)) return "network";
  if (/\b(AssertionError|expect\()/.test(message)) return "assertion";
  if (/\b(SyntaxError|TypeError|ReferenceError)\b/.test(message)) return "runtime";
  return "unknown";
}

function sourceLocation({ file, line, column }) {
  if (!file || !Number.isSafeInteger(line) || line < 1) return;
  const relative = path.relative(path.resolve(import.meta.dirname, ".."), file).split(path.sep).join("/");
  if (!/^(?:(?:tests|scripts|src)\/[\w./-]+\.[cm]?[jt]sx?|playwright\.config\.ts)$/.test(relative) || !existsSync(file)) return;
  return { file: relative, line, column: Number.isSafeInteger(column) && column > 0 ? column : undefined };
}

// Playwright can supply only a stack for runner errors. Never emit raw frames or error text.
function diagnostic(error) {
  let location = error.location && sourceLocation(error.location);
  if (!location && error.stack) {
    for (const frame of error.stack.split("\n")) {
      const match = /^\s*at (?:.* \()?(.+):(\d+):(\d+)\)?$/.exec(frame);
      if (!match) continue;
      location = sourceLocation({ file: match[1], line: Number(match[2]), column: Number(match[3]) });
      if (location) break;
    }
  }
  return { category: category(error.message), ...location };
}

export default class VerificationReporter {
  progressPath = process.env.TIGERDUCK_CI_PROGRESS;

  printsToStdio() {
    // In CI, suppress Playwright's fallback terminal reporter, which can print raw errors.
    return Boolean(this.progressPath);
  }

  progress(event, fields) {
    if (!this.progressPath) return;
    const line = JSON.stringify({ event, at: new Date().toISOString(), ...fields }) + "\n";
    appendFileSync(this.progressPath, line);
    process.stdout.write(line);
  }

  onBegin(_config, suite) {
    this.suite = suite;
    if (this.progressPath) {
      this.progress("run-start", {
        sha: process.env.GITHUB_SHA,
        platform: process.platform,
        runId: process.env.GITHUB_RUN_ID,
        attempt: process.env.GITHUB_RUN_ATTEMPT,
        total: suite.allTests().length,
      });
    }
  }

  onTestBegin(test, result) {
    if (!this.progressPath) return;
    this.progress("test-start", {
      title: test.titlePath().filter(Boolean).join(" > "),
      worker: result.workerIndex,
      retry: result.retry,
    });
  }

  onTestEnd(test, result) {
    if (!this.progressPath) return;
    const failureLines = result.errors.flatMap(({ location }) =>
      location?.file === test.location?.file && Number.isSafeInteger(location?.line) ? [location.line] : []);
    this.progress("test-end", {
      title: test.titlePath().filter(Boolean).join(" > "),
      worker: result.workerIndex,
      retry: result.retry,
      durationMs: result.duration,
      status: result.status,
      failureLines,
      failures: result.errors.map(diagnostic),
    });
  }

  onError(error) {
    if (this.progressPath) this.progress("runner-error", { failure: diagnostic(error) });
  }

  onEnd(result) {
    this.progress("run-end", { status: result.status, durationMs: result.duration });
    if (this.progressPath && !process.env.TIGERDUCK_SUITE_REPORT) return;
    if (!process.env.TIGERDUCK_SUITE_REPORT) throw new Error("Use this reporter through npm run verify:local.");
    const tests = this.suite?.allTests() ?? [];
    const titles = tests.map(test => test.titlePath().filter(Boolean).join(" > "));
    const report = {
      runId: process.env.TIGERDUCK_VERIFICATION_RUN,
      status: this.suite ? result.status : "failed",
      inventory: createHash("sha256").update(JSON.stringify([...titles].sort())).digest("hex"),
      total: tests.length, passed: 0, failed: [], skipped: [],
    };
    for (const [index, test] of tests.entries()) {
      const title = titles[index];
      switch (test.outcome()) {
        case "expected":
          if (test.results.at(-1)?.status === "passed") report.passed++;
          else report.failed.push(title);
          break;
        case "skipped":
          report.skipped.push(title);
          break;
        default:
          report.failed.push(title);
      }
    }
    writeFileSync(process.env.TIGERDUCK_SUITE_REPORT, JSON.stringify(report, null, 2));
  }
}
