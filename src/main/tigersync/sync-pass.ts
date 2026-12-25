import type { TigerSyncCategory } from "../../shared/tigersync";
import type { SchoolSession } from "../school/school-login";
import type { SyncAccount } from "./client";
import type { SyncApplyTracker } from "./sync-apply-report";

export interface SyncPass {
  session: SchoolSession;
  account: SyncAccount;
  reenabled: TigerSyncCategory[];
  /** What this pass read and applied, settled by the coordinator into one apply report. */
  applyReport: SyncApplyTracker;
  finishChecks(checked: TigerSyncCategory[]): Promise<void>;
}
