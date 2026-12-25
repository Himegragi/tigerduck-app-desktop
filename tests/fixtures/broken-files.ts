import type { ElectronApplication } from "@playwright/test";

/** From now until the app quits, `method` fails for a path ending in `ending`, `times` times. */
export function breakFile(desktop: ElectronApplication, method: "rm" | "rename", ending: string, times = 1_000) {
  return desktop.evaluate((_, [method, ending, times]) => {
    const files = process.getBuiltinModule("node:fs/promises") as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
    const original = files[method];
    let left = times;
    files[method] = (...args) => {
      const path = String(args[method === "rm" ? 0 : 1]).replaceAll("\\", "/");
      if (!path.endsWith(ending) || left-- <= 0) return original(...args);
      Reflect.set(globalThis, "fileFailures", [...Reflect.get(globalThis, "fileFailures") as string[] ?? [], method]);
      return Promise.reject(new Error("fixture file failure"));
    };
  }, [method, ending, times] as const);
}

/** The method of every call that failed that way, in order. */
export const fileFailures = (desktop: ElectronApplication) =>
  desktop.evaluate(() => Reflect.get(globalThis, "fileFailures") as string[] | undefined);
