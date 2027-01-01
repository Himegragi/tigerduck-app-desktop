import { createHash } from "node:crypto";

export function accountCacheKey(studentId: string) {
  return createHash("sha256").update(studentId).digest("hex");
}
