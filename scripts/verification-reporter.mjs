import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import process from "node:process";

export default class VerificationReporter {
  onBegin(_config, suite) {
    this.suite = suite;
  }

  onEnd(result) {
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
