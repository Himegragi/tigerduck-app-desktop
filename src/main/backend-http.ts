import { productionBackendRoot } from "./backend-endpoint";

// Same rule as the Mac app's APIVersionGate: a 410 retires this app unless its
// error code names some other reason.
const retiringCodes = new Set(["api_retired", "app_version_retired"]);

async function errorCode(response: Response): Promise<string | undefined> {
  try {
    const value: unknown = await response.json();
    if (typeof value === "object" && value !== null && "error" in value && typeof value.error === "string") {
      return value.error;
    }
  } catch {
    // A body that is not JSON carries no error code.
  }
  return undefined;
}

/** Every request to the TigerDuck backend goes through here; school servers do not. */
export class BackendHttp {
  private updateRequired = false;
  private readonly updateRequiredListeners = new Set<() => void>();

  /** `root` gives the backend's current root URL, ending in `/`; it can change between requests. */
  constructor(private readonly root: () => string = () => productionBackendRoot) {}

  /** The backend's root in use now, ending in `/`. */
  currentRoot(): string {
    return this.root();
  }

  /**
   * Resolves a backend path such as `/v4/sync` under `root`, keeping any path prefix. The root in
   * use is the default; a request meant for one particular backend, such as the one that issued a
   * token, names that backend's root.
   */
  url(path: string, root = this.root()): URL {
    return new URL(path.replace(/^\/+/, ""), root);
  }

  async fetch(path: string, init?: RequestInit, root?: string): Promise<Response> {
    const response = await fetch(this.url(path, root), init);
    if (response.status === 410 && !this.updateRequired) {
      const code = await errorCode(response.clone());
      if (code === undefined || retiringCodes.has(code)) this.requireUpdate();
    }
    return response;
  }

  /** Latched in memory only, like the Mac app: a relaunch asks the server again. */
  isUpdateRequired() {
    return this.updateRequired;
  }

  onUpdateRequired(listener: () => void): () => void {
    this.updateRequiredListeners.add(listener);
    return () => this.updateRequiredListeners.delete(listener);
  }

  private requireUpdate() {
    if (this.updateRequired) return;
    this.updateRequired = true;
    for (const listener of this.updateRequiredListeners) listener();
  }
}
