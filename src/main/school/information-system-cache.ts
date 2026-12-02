import type { CachedInformationSystem, InformationSystemGroup, InformationSystemLanguage, InformationSystemResult } from "../../shared/information-system";
import { accountCacheKey } from "../account-cache-key";
import type { LocalCache } from "../local-cache";
import type { PersonalCaches } from "../personal-caches";
import { isInformationSystemDirectory, openingInformationSystemLink } from "./information-system";
import { SchoolSessionExpired } from "./school-http";
import { type SchoolLogin, SchoolPasswordRequired, type SchoolSession } from "./school-login";

const freshnessLifetime = 24 * 60 * 60 * 1_000;

export class SchoolInformationSystem {
  private readonly caches = new Map<string, LocalCache<InformationSystemGroup[]>>();

  private readonly needsReload = new WeakSet<LocalCache<InformationSystemGroup[]>>();

  constructor(private readonly school: SchoolLogin, private readonly personalCaches: PersonalCaches) {}

  async readCached(session: SchoolSession, language: InformationSystemLanguage): Promise<CachedInformationSystem | undefined> {
    const cache = this.cacheFor(session.studentId, language);
    const snapshot = await cache.read().catch(() => undefined);
    this.checkSession(session);
    if (!snapshot) return;
    return {
      groups: this.openingLinks(snapshot.data),
      fetchedAt: snapshot.lastUpdatedAt,
      fresh: !this.needsReload.has(cache) && Date.now() - Date.parse(snapshot.lastUpdatedAt) < freshnessLifetime,
    };
  }

  async read(session: SchoolSession, language: InformationSystemLanguage, forceRefresh = false): Promise<InformationSystemResult> {
    const cache = this.cacheFor(session.studentId, language);
    const snapshot = forceRefresh ? undefined : await this.readCached(session, language);
    if (snapshot?.fresh) return { groups: snapshot.groups, fetchedAt: snapshot.fetchedAt };
    try {
      const { data, lastUpdatedAt } = await this.fetchAndSave(session, language, cache);
      this.needsReload.delete(cache);
      return { groups: this.openingLinks(data), fetchedAt: lastUpdatedAt };
    } catch (error) {
      this.checkSession(session);
      if (!(error instanceof SchoolPasswordRequired)) throw error;
      // The next successful sign-in must reload even if a forced refresh found the session expired.
      this.needsReload.add(cache);
      const cached = snapshot ?? (forceRefresh ? await this.readCached(session, language) : undefined);
      return { error: "sign-in-required", cachedGroups: cached?.groups };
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
    const cache = this.caches.get(path) ?? this.personalCaches.register(path, isInformationSystemDirectory);
    this.caches.set(path, cache);
    return cache;
  }

  private async fetchAndSave(session: SchoolSession, language: InformationSystemLanguage, cache: LocalCache<InformationSystemGroup[]>) {
    const groups = await this.school.informationSystem(session, language);
    this.checkSession(session);
    const lastUpdatedAt = new Date(Date.now()).toISOString();
    await cache.update(() => session === this.school.getSession() ? groups : undefined, lastUpdatedAt).catch(() => {
      // The live directory is still usable if the snapshot could not be saved.
    });
    this.checkSession(session);
    return { data: groups, lastUpdatedAt };
  }

  private checkSession(session: SchoolSession) {
    if (session !== this.school.getSession()) throw new SchoolSessionExpired();
  }
}
