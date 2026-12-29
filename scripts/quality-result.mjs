import console from "node:console";
import { appendFileSync } from "node:fs";

export async function checked(label, run, summary) {
  let status = "failed";
  try {
    const result = await run();
    status = "passed";
    return result;
  } finally {
    const line = `${label} — ${status}`;
    console.log(line);
    if (summary) appendFileSync(summary, `- ${line}\n`);
  }
}
