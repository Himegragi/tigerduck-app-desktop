import type { CachedInformationSystem, InformationSystemGroup, InformationSystemLanguage, InformationSystemResult } from "../../shared/information-system";
import { accountCacheKey } from "../account-cache-key";
import type { LocalCache } from "../local-cache";
import type { PersonalCaches } from "../personal-caches";
import { isInformationSystemDirectory, openingInformationSystemLink, PortalServiceNotSignedIn, UnreadableInformationSystemPage } from "./information-system";
import { schoolCacheFreshnessMs } from "./school-cache-freshness";
import { isRefusedSignIn, SchoolServiceRetryExpired, SchoolSessionExpired } from "./school-http";
import { type SchoolLogin, SchoolPasswordRequired, type SchoolSession } from "./school-login";

export class SchoolInformationSystem {
  private readonly caches = new Map<string, LocalCache<InformationSystemGroup[]>>();
  private readonly pending = new WeakMap<LocalCache<InformationSystemGroup[]>, {
    session: SchoolSession;
    result: Promise<InformationSystemResult>;
  }>();

  private readonly needsReload = new Set<LocalCache<InformationSystemGroup[]>>();

  private readonly unreadablePages = new Map<InformationSystemLanguage, { session: SchoolSession; failedAt: number }>();

  constructor(private readonly school: SchoolLogin, private readonly personalCaches: PersonalCaches) {}

  clear() {
    this.caches.clear();
    this.needsReload.clear();
    this.unreadablePages.clear();
  }

  async readCached(session: SchoolSession, language: InformationSystemLanguage): Promise<CachedInformationSystem | undefined> {
    this.checkSession(session);
    const cache = this.cacheFor(session.studentId, language);
    const saved = await cache.read().catch(() => undefined);
    this.checkSession(session);
    const now = Date.now();
    const fresh = !!saved && !this.needsReload.has(cache) && now - Date.parse(saved.lastUpdatedAt) < schoolCacheFreshnessMs;
    const unreadable = this.unreadablePages.get(language);
    const error = !fresh && unreadable?.session === session && now - unreadable.failedAt < schoolCacheFreshnessMs
      ? "invalid-response" : undefined;
    if (!saved && !error) return;
    const snapshot = saved && { groups: this.openingLinks(saved.data), fetchedAt: saved.lastUpdatedAt };
    return { snapshot, fresh, error };
  }

  async read(session: SchoolSession, language: InformationSystemLanguage, forceRefresh = false): Promise<InformationSystemResult> {
    this.checkSession(session);
    const cached = forceRefresh ? undefined : await this.readCached(session, language);
    this.checkSession(session);
    if (cached?.fresh && cached.snapshot) return cached.snapshot;
    if (cached?.error) return { error: cached.error };
    const cache = this.cacheFor(session.studentId, language);
    let pending = this.pending.get(cache);
    if (pending?.session !== session) {
      pending = { session, result: this.load(session, language, cache, cached) };
      this.pending.set(cache, pending);
    }
    try {
      const result = await pending.result;
      this.checkSession(session);
      return result;
    } catch (error) {
      this.checkSession(session);
      throw error;
    } finally {
      if (this.pending.get(cache) === pending) this.pending.delete(cache);
    }
  }

  private async load(session: SchoolSession, language: InformationSystemLanguage,
    cache: LocalCache<InformationSystemGroup[]>, cached: CachedInformationSystem | undefined): Promise<InformationSystemResult> {
    try {
      const { data, lastUpdatedAt } = await this.fetchAndSave(session, language, cache);
      this.checkSession(session);
      this.needsReload.delete(cache);
      this.unreadablePages.delete(language);
      return { groups: this.openingLinks(data), fetchedAt: lastUpdatedAt };
    } catch (error) {
      this.checkSession(session);
      if (error instanceof PortalServiceNotSignedIn) return { error: "not-signed-in" };
      if (isRefusedSignIn(error)) return { error: "sign-in-failed", reason: error.reason };
      if (error instanceof UnreadableInformationSystemPage || error instanceof SchoolServiceRetryExpired) {
        this.unreadablePages.set(language, { session, failedAt: Date.now() });
        return { error: "invalid-response" };
      }
      if (!(error instanceof SchoolPasswordRequired)) throw error;
      // The next successful sign-in must reload even if a forced refresh found the session expired.
      this.needsReload.add(cache);
      const fallback = cached ?? await this.readCached(session, language);
      this.checkSession(session);
      return { error: "sign-in-required", cachedGroups: fallback?.snapshot?.groups };
    }
  }

  private openingLinks(groups: InformationSystemGroup[]) {
    return groups.map(({ category, links }) => ({
      category,
      links: links.map(({ name, url }) => ({ name, url: openingInformationSystemLink(url) })),
    }));
  }

  private cacheFor(studentId: string, language: InformationSystemLanguage) {
    const path = `information-system/${accountCacheKey(studentId)}/${language}.json`;
    const cache = this.caches.get(path) ??
      this.personalCaches.register(path, isInformationSystemDirectory, { releaseOnClear: true });
    this.caches.set(path, cache);
    return cache;
  }

  private async fetchAndSave(session: SchoolSession, language: InformationSystemLanguage, cache: LocalCache<InformationSystemGroup[]>) {
    const groups = await this.school.readWithRetry(session, () => this.school.informationSystem(session, language));
    this.checkSession(session);
    const lastUpdatedAt = new Date(Date.now()).toISOString();
    await cache.update(() => groups, lastUpdatedAt, () => session === this.school.getSession()).catch(() => {
      // The live directory is still usable if the snapshot could not be saved.
    });
    this.checkSession(session);
    return { data: groups, lastUpdatedAt };
  }

  private checkSession(session: SchoolSession) {
    if (session !== this.school.getSession()) throw new SchoolSessionExpired();
  }
}
