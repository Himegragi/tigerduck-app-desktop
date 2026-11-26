import type { TigerSyncCategory } from "../../shared/tigersync";
import type { SchoolSession } from "../school/school-login";
import type { SyncAccount } from "./client";

export interface SyncPass {
  session: SchoolSession;
  account: SyncAccount;
  reenabled: TigerSyncCategory[];
  finishChecks(checked: TigerSyncCategory[]): Promise<void>;
}
