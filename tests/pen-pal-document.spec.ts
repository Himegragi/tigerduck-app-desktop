import { expect, test } from "@playwright/test";
import { accountCacheKey } from "../src/main/account-cache-key";
import { LocalCache } from "../src/main/local-cache";
import type { SchoolSession } from "../src/main/school/school-login";
import type { ImportedTimetables } from "../src/main/timetable/imported-timetables";
import type { TigerSyncClient } from "../src/main/tigersync/client";
import {
  isOwnedPenPalsDocument,
  PenPalDocumentSync,
  PenPalPreferencesStore,
  type OwnedPenPalsDocument,
} from "../src/main/tigersync/pen-pals-document";
import type { ImportedTimetable } from "../src/shared/timetable";

// Focused unit seams for two races that cannot be driven deterministically from the
// student-visible Electron UI: the interval between adopting a synced document and
// projecting it onto the drawn list (#219 fix 2), and an own-nickname read finishing
// after the school session ended (fix 3). Both drive the real store and sync classes.

const pennyId = "0b6f2b0e-52c7-4b0c-9e0f-6a1f4c1d2e3f";
const hanaId = "1c7a3c1f-63d8-4c1d-af10-7b2a5d2e3f40";
const t1 = "2026-12-09T02:00:00.000Z";
const t2 = "2026-12-10T02:00:00.000Z";
const t3 = "2026-12-11T02:00:00.000Z";

function penPal(id: string, studentId: string, name: string, nickname: string): ImportedTimetable {
  return {
    id: `person-${id}`,
    studentId,
    nickname,
    terms: [],
    penPal: {
      pairingId: id,
      name,
      pairedAt: "2026-12-09T01:45:00.000Z",
      allowsMe: { liveClassTable: true, clubs: false, assignments: false },
      iAllow: { liveClassTable: true, clubs: false, assignments: false },
      paused: false,
      colors: {},
    },
  };
}

function deferred() {
  let release!: () => void;
  const promise = new Promise<void>(resolve => {
    release = resolve;
  });
  return { promise, release };
}

// eslint-disable-next-line no-empty-pattern
test("a rename overlapping a synced name change for another pen pal cannot stamp the stale name back", async ({}, testInfo) => {
  const cache = new LocalCache<OwnedPenPalsDocument>(testInfo.outputPath("pen-pals.json"), isOwnedPenPalsDocument);
  await cache.write({
    owner: accountCacheKey("S"),
    document: {
      pen_pals: {
        [pennyId]: { nickname: "", nickname_at: t1, section: "rotation", section_at: t1 },
        [hanaId]: { nickname: "Hana", nickname_at: t1, section: "rotation", section_at: t1 },
      },
    },
    unsent: false,
  });

  let people: ImportedTimetable[] = [
    penPal(pennyId, "B20000001", "Penny", "Penny"),
    penPal(hanaId, "B20000002", "Hana", "Hana"),
  ];
  const stalePeople = people;
  const gate = deferred();
  let enteredProjection!: () => void;
  const entered = new Promise<void>(resolve => {
    enteredProjection = resolve;
  });
  const imports = {
    readAll: async () => ({ people: structuredClone(people) }),
    replace: async (_session: unknown, edit: (current: ImportedTimetable[]) => ImportedTimetable[] | undefined) => {
      enteredProjection();
      await gate.promise;
      const next = edit(structuredClone(people));
      if (!next) return false;
      people = next;
      return true;
    },
  } as unknown as ImportedTimetables;
  const client = {
    request: async () => ({
      document: {
        pen_pals: {
          [hanaId]: { nickname: "Hana-chan", nickname_at: t2, section: "rotation", section_at: t2 },
        },
      },
      revision: 5,
    }),
  } as unknown as TigerSyncClient;
  const store = new PenPalPreferencesStore(cache, () => Date.parse(t3),
    async () => structuredClone(people));
  const sync = new PenPalDocumentSync(client, store, imports, () => {});
  const session = { studentId: "S" } as unknown as SchoolSession;
  const account = { studentId: "S", signal: new AbortController().signal, isCurrent: () => true };

  const syncing = sync.sync(session, account, true);
  await entered; // the document is adopted; its projection onto the list is gated here

  // The student renames Penny while Hana's new name has not reached the drawn list. As in
  // the rename handler, editing the list and recording it run as one locked step; on a
  // build without the lock this runs unlocked, which is the interleaving under test.
  const renameAndRecord = async () => {
    people = people.map(person => person.penPal?.pairingId === pennyId ? { ...person, nickname: "Plymouth" } : person);
    return store.recordList("S", () => true, stalePeople);
  };
  const exclusive = (store as { exclusive?: PenPalPreferencesStore["exclusive"] }).exclusive;
  const recording = exclusive ? store.exclusive(renameAndRecord) : renameAndRecord();
  gate.release();
  await Promise.all([syncing, recording]);

  const document = await store.localDocument(accountCacheKey("S"));
  expect(document.penPals[hanaId]?.nickname?.value).toBe("Hana-chan");
  expect(document.penPals[pennyId]?.nickname?.value).toBe("Plymouth");
});

// eslint-disable-next-line no-empty-pattern
test("the own nickname read reports nothing once the session that started it has ended", async ({}, testInfo) => {
  const extras = deferred();
  class GatedCache extends LocalCache<OwnedPenPalsDocument> {
    override async read() {
      await extras.promise;
      return super.read();
    }
  }
  const cache = new GatedCache(testInfo.outputPath("pen-pals.json"), isOwnedPenPalsDocument);
  const store = new PenPalPreferencesStore(cache);
  // Seed through a plain cache on the same file, so the gated read is the one under test.
  await new LocalCache<OwnedPenPalsDocument>(testInfo.outputPath("pen-pals.json"), isOwnedPenPalsDocument).write({
    owner: accountCacheKey("S"),
    document: { pen_pals: {}, own: { nickname: "Me Myself", nickname_at: t1 } },
    unsent: false,
  });

  let current = true;
  const reading = store.ownNickname("S", () => current);
  current = false;
  extras.release();
  await expect(reading).resolves.toBe("");
});
