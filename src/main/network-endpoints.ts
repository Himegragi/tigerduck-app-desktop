declare const TIGERDUCK_TEST_BUILD: boolean;

function loopbackOrigin(value: string | undefined, setting: string): string | undefined {
  if (value === undefined) return undefined;
  const url = URL.parse(value);
  if (!url || url.protocol !== "http:" ||
      !["127.0.0.1", "[::1]"].includes(url.hostname) || !url.port || value !== url.origin) {
    throw new Error(`${setting} must be an HTTP loopback origin with an explicit port`);
  }
  return url.origin;
}

export function readTestNetworkEndpoints() {
  if (TIGERDUCK_TEST_BUILD) {
    return {
      backend: loopbackOrigin(process.env.TIGERDUCK_TEST_BACKEND_ORIGIN, "TIGERDUCK_TEST_BACKEND_ORIGIN"),
      school: loopbackOrigin(process.env.TIGERDUCK_TEST_SCHOOL_ORIGIN, "TIGERDUCK_TEST_SCHOOL_ORIGIN"),
    };
  }
  return {};
}

export function schoolSourceUrl(value: string, testSchoolOrigin?: string): string | undefined {
  const source = URL.parse(value);
  if (!source || !["https:", "http:"].includes(source.protocol) || source.username || source.password ||
      (source.hostname !== "ntust.edu.tw" && !source.hostname.endsWith(".ntust.edu.tw"))) {
    return undefined;
  }
  if (!testSchoolOrigin) return source.href;

  const localSource = new URL(testSchoolOrigin);
  localSource.pathname = source.pathname;
  localSource.search = source.search;
  localSource.hash = source.hash;
  return localSource.href;
}
