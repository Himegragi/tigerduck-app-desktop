import { safeStorage } from "electron";
import { LocalCache } from "./local-cache";

declare const TIGERDUCK_TEST_BUILD: boolean;

export class SecureStore<T> {
  private readonly ciphertext: LocalCache<string>;

  constructor(path: string, private readonly validate: (value: unknown) => value is T) {
    this.ciphertext = new LocalCache(path, (value): value is string => typeof value === "string");
  }

  async read(): Promise<T | undefined> {
    try {
      if (!this.isAvailable()) return undefined;
      const snapshot = await this.ciphertext.read();
      if (!snapshot) return undefined;
      const value: unknown = JSON.parse(safeStorage.decryptString(Buffer.from(snapshot.data, "base64")));
      return this.validate(value) ? value : undefined;
    } catch {
      return undefined;
    }
  }

  async write(value: T): Promise<boolean> {
    let encrypted: Buffer;
    try {
      if (!this.isAvailable()) return false;
      encrypted = safeStorage.encryptString(JSON.stringify(value));
    } catch {
      return false;
    }
    await this.ciphertext.write(encrypted.toString("base64"));
    return true;
  }

  clear(): Promise<void> {
    return this.ciphertext.clear();
  }

  private isAvailable(): boolean {
    if (TIGERDUCK_TEST_BUILD && process.env.TIGERDUCK_TEST_KEYSTORE === "unavailable") return false;
    if (!safeStorage.isEncryptionAvailable()) return false;
    if (process.platform !== "linux") return true;
    const backend = safeStorage.getSelectedStorageBackend();
    return backend !== "basic_text" && backend !== "unknown";
  }
}
