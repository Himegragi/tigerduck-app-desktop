import type { InformationSystemGroup, InformationSystemLanguage } from "../../shared/information-system";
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

  async read(session: SchoolSession, language: InformationSystemLanguage, forceRefresh = false): Promise<InformationSystemGroup[]> {
    const cache = this.cacheFor(session.studentId, language);
    if (forceRefresh) return this.fetchAndSave(session, language, cache);
    const snapshot = await cache.read().catch(() => undefined);
    this.checkSession(session);
    const groups = snapshot && Date.now() - Date.parse(snapshot.lastUpdatedAt) < freshnessLifetime
      ? snapshot.data
      : await this.fetchAndSave(session, language, cache);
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
    return groups;
  }

  private checkSession(session: SchoolSession) {
    if (session !== this.school.getSession()) throw new SchoolSessionExpired();
  }
}
