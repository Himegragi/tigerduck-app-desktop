import { expect, test } from "./fixtures/network";
import { fakeSchoolLogin, withFakeTigerDuckLogin } from "./fixtures/school-login";
import { signOutButton } from "./fixtures/settings";
import { signInToSchool } from "./fixtures/sign-in";

test.use({ systemLanguages: ["en-US"] });

for (const [operation, hold] of [
  ["mark read", "read"],
  ["recover pending mark", "read"],
  ["mark read", "write"],
  ["list", "read"],
  ["list", "write"],
  ["taxonomy", "write"],
  ["detail", "write"],
] as const) {
  test(`sign-out during a cache ${hold} stops further disk changes for ${operation}`, async ({
    page, desktop, backendHandler, schoolHandler,
  }) => {
    schoolHandler.respond = fakeSchoolLogin();
    let loggedOut = false;
    backendHandler.respond = withFakeTigerDuckLogin((request, response) => {
      if (request.method === "DELETE" && request.url?.startsWith("/v4/devices/")) {
        loggedOut = true;
        request.resume();
        return response.writeHead(204).end();
      }
      const summary = { id: 105, title: "Private", title_clean: null, canonical_org: null, posted_at: null, summary: null };
      if (request.url === "/v4/bulletins?limit=30") {
        return response.end(JSON.stringify({ items: [summary], next_cursor: null }));
      }
      if (request.url === "/v4/bulletins/taxonomy") return response.end(JSON.stringify({ orgs: [], tags: [] }));
      if (request.url === "/v4/bulletins/105") {
        return response.end(JSON.stringify({
          ...summary, body_clean: null, body_md: null, raw_publisher: null, source_url: "",
        }));
      }
      response.writeHead(404).end();
    });
    await expect(await signInToSchool(page)).toHaveCount(0);
    const signOut = await signOutButton(desktop, page);
    const recover = operation === "recover pending mark";
    const disk = await desktop.evaluateHandle((_, { busy, hold }) => {
      const fs = process.getBuiltinModule("node:fs/promises") as typeof import("node:fs/promises");
      const matches = (path: unknown) => typeof path === "string" && /[\\/]personal[\\/]bulletin(s|-history)[\\/]/.test(path);
      const gate = Promise.withResolvers<void>();
      const events: string[] = [];
      fs.readFile = new Proxy(fs.readFile, {
        async apply(read, self, args) {
          if (hold === "read" && matches(args[0])) {
            if (busy) {
              busy = false;
              throw Object.assign(new Error("File is busy"), { code: "EBUSY" });
            }
            events.push("read held");
            await gate.promise;
            events.push("read released");
          }
          return Reflect.apply(read, self, args);
        },
      });
      fs.writeFile = new Proxy(fs.writeFile, {
        async apply(write, self, args) {
          const result = await Reflect.apply(write, self, args);
          if (matches(args[0])) {
            events.push("write");
            if (hold === "write") await gate.promise;
          }
          return result;
        },
      });
      fs.rename = new Proxy(fs.rename, {
        apply(rename, self, args) {
          if (matches(args[1])) events.push("rename");
          return Reflect.apply(rename, self, args);
        },
      });
      return { events, release: gate.resolve };
    }, { busy: recover, hold });
    if (recover) {
      await expect(page.evaluate(() => window.tigerDuck.setBulletinsRead([105], true))).resolves.toEqual([105]);
    }
    const result = page.evaluate(async operation => {
      const api = window.tigerDuck;
      switch (operation) {
        case "list": return api.listBulletins(null);
        case "taxonomy": return api.getBulletinTaxonomy().catch(() => "rejected");
        case "detail": return api.getBulletin(105).catch(() => "rejected");
        case "recover pending mark": return api.getReadBulletinIds();
        case "mark read": return api.setBulletinsRead([105], true);
      }
    }, operation);
    try {
      await expect.poll(() => disk.evaluate(state => state.events)).toContain(hold === "read" ? "read held" : "write");
      await signOut.click();
      await expect.poll(() => loggedOut).toBe(true);
    } finally {
      await disk.evaluate(state => state.release());
    }
    if (operation === "list") expect(await result).toMatchObject({ ok: false });
    else if (operation === "detail" || operation === "taxonomy") expect(await result).toBe("rejected");
    else expect(await result).toEqual([]);
    expect(await disk.evaluate(state => state.events)).toEqual(hold === "read" ? ["read held", "read released"] : ["write"]);
  });
}
