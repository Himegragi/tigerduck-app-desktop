import { createHash } from "node:crypto";
import { appendFileSync, writeFileSync } from "node:fs";
import process from "node:process";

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
    });
  }

  onError() {
    // A runner error may contain credentials, response bodies, or personal data.
    this.progress("runner-error");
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
