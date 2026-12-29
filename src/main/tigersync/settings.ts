import { accountCacheKey } from "../account-cache-key";
import {
  classTablePreferences, defaultTigerSyncPreferences, syncEnabled, tigerSyncFields, type TigerSyncCategory, type TigerSyncPreferences,
} from "../../shared/tigersync";
import type { LocalCache } from "../local-cache";
import { isRecord } from "../timetable/course-selection";

interface OwnedPreferences {
  owner: string;
  value: TigerSyncPreferences;
  reenabled: TigerSyncCategory[];
}

export function isTigerSyncPreferences(value: unknown): value is OwnedPreferences {
  return isRecord(value) && typeof value.owner === "string" &&
    isRecord(value.value) && tigerSyncFields.every((key) => typeof (value.value as Record<string, unknown>)[key] === "boolean") &&
    Array.isArray(value.reenabled) && value.reenabled.every((key: unknown) =>
      tigerSyncFields.some((category) => category !== "cloud_sync_enabled" && category === key));
}

export class TigerSyncSettings {
  constructor(private readonly cache: LocalCache<OwnedPreferences>) {}

  async read(studentId: string, isCurrent: () => boolean): Promise<OwnedPreferences> {
    const owner = accountCacheKey(studentId);
    const saved = (await this.cache.read())?.data;
    if (!isCurrent()) throw new Error("School session changed");
    return saved?.owner === owner ? saved : { owner, value: defaultTigerSyncPreferences, reenabled: [] };
  }

  change(studentId: string, patch: Partial<TigerSyncPreferences>, isCurrent: () => boolean) {
    const owner = accountCacheKey(studentId);
    return this.cache.update((saved) => {
      if (!isCurrent()) return undefined;
      const previous = saved?.owner === owner ? saved.value : defaultTigerSyncPreferences;
      const value = { ...previous, ...patch, ...classTablePreferences(patch.sync_courses ?? previous.sync_courses) };
      const reenabled = new Set(saved?.owner === owner ? saved.reenabled : []);
      for (const category of tigerSyncFields) {
        if (category === "cloud_sync_enabled") continue;
        if (!syncEnabled(value, category)) reenabled.delete(category);
        else if (!syncEnabled(previous, category)) reenabled.add(category);
      }
      return { owner, value, reenabled: [...reenabled] };
    });
  }

  finishChecks(studentId: string, checked: readonly TigerSyncCategory[], isCurrent: () => boolean) {
    const owner = accountCacheKey(studentId);
    return this.cache.update((saved) => {
      if (saved?.owner !== owner || !isCurrent()) return undefined;
      return { ...saved, reenabled: saved.reenabled.filter((category) => !checked.includes(category)) };
    });
  }
}
