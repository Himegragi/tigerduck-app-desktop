import { writeFileSync } from "node:fs";
import process from "node:process";

export default class VerificationReporter {
  onBegin(_config, suite) {
    this.suite = suite;
  }

  onEnd(result) {
    const report = { status: result.status, passed: 0, failed: [], skipped: [] };
    for (const test of this.suite.allTests()) {
      const title = test.titlePath().filter(Boolean).join(" > ");
      switch (test.outcome()) {
        case "expected":
          report.passed++;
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
