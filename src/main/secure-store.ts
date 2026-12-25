import { safeStorage } from "electron";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { LocalCache } from "./local-cache";

declare const TIGERDUCK_TEST_BUILD: boolean;

function selectKeystore() {
  if (TIGERDUCK_TEST_BUILD) {
    const mode = process.env.TIGERDUCK_TEST_KEYSTORE;
    if (mode === "unavailable") return undefined;
    if (mode === "available") {
      // Synthetic credentials only. Tests can reopen their profile without an OS keyring.
      const key = createHash("sha256").update("TigerDuck test keystore").digest();
      return {
        encryptString(value: string) {
          const nonce = randomBytes(12);
          const cipher = createCipheriv("aes-256-gcm", key, nonce);
          const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
          return Buffer.concat([nonce, cipher.getAuthTag(), ciphertext]);
        },
        decryptString(value: Buffer) {
          const decipher = createDecipheriv("aes-256-gcm", key, value.subarray(0, 12));
          decipher.setAuthTag(value.subarray(12, 28));
          return Buffer.concat([decipher.update(value.subarray(28)), decipher.final()]).toString("utf8");
        },
      };
    }
  }
  if (!safeStorage.isEncryptionAvailable()) return undefined;
  if (process.platform === "linux") {
    const backend = safeStorage.getSelectedStorageBackend();
    if (backend === "basic_text" || backend === "unknown") return undefined;
  }
  return safeStorage;
}

export class SecureStore<T> {
  private readonly ciphertext: LocalCache<string>;

  constructor(path: string, private readonly validate: (value: unknown) => value is T) {
    this.ciphertext = new LocalCache(path, (value): value is string => typeof value === "string");
  }

  async read(): Promise<T | undefined> {
    try {
      const keystore = selectKeystore();
      if (!keystore) return undefined;
      const snapshot = await this.ciphertext.read();
      if (!snapshot) return undefined;
      const value: unknown = JSON.parse(keystore.decryptString(Buffer.from(snapshot.data, "base64")));
      return this.validate(value) ? value : undefined;
    } catch {
      return undefined;
    }
  }

  /** When the file was last written. */
  async savedAt(): Promise<string | undefined> {
    return (await this.ciphertext.read())?.lastUpdatedAt;
  }

  async write(value: T): Promise<boolean> {
    let encrypted: Buffer;
    try {
      const keystore = selectKeystore();
      if (!keystore) return false;
      encrypted = keystore.encryptString(JSON.stringify(value));
    } catch {
      return false;
    }
    await this.ciphertext.write(encrypted.toString("base64"));
    return true;
  }

  clear(): Promise<void> {
    return this.ciphertext.clear();
  }
}
