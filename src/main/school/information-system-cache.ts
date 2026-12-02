import type { InformationSystemGroup, InformationSystemLanguage, InformationSystemSnapshot } from "../../shared/information-system";
import { accountCacheKey } from "../account-cache-key";
import type { LocalCache } from "../local-cache";
import type { PersonalCaches } from "../personal-caches";
import { isInformationSystemDirectory, openingInformationSystemLink } from "./information-system";
import { SchoolSessionExpired } from "./school-http";
import type { SchoolLogin, SchoolSession } from "./school-login";

const freshnessLifetime = 24 * 60 * 60 * 1_000;

export class SchoolInformationSystem {
  private readonly caches = new Map<string, LocalCache<InformationSystemGroup[]>>();

  constructor(private readonly school: SchoolLogin, private readonly personalCaches: PersonalCaches) {}

  async readCachedFetchedAt(session: SchoolSession, language: InformationSystemLanguage): Promise<string | undefined> {
    const snapshot = await this.cacheFor(session.studentId, language).read().catch(() => undefined);
    this.checkSession(session);
    return snapshot?.lastUpdatedAt;
  }

  async read(session: SchoolSession, language: InformationSystemLanguage, forceRefresh = false): Promise<InformationSystemSnapshot> {
    const cache = this.cacheFor(session.studentId, language);
    const snapshot = forceRefresh ? undefined : await cache.read().catch(() => undefined);
    this.checkSession(session);
    const { data, lastUpdatedAt } = snapshot && Date.now() - Date.parse(snapshot.lastUpdatedAt) < freshnessLifetime
      ? snapshot
      : await this.fetchAndSave(session, language, cache);
    return {
      groups: data.map(({ category, links }) => ({
        category,
        links: links.map(({ name, url }) => ({ name, url: openingInformationSystemLink(url) })),
      })),
      fetchedAt: lastUpdatedAt,
    };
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
