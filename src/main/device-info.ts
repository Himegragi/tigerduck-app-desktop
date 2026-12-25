import { readFile } from "node:fs/promises";
import { release } from "node:os";

// The backend refuses anything longer.
const maxOsVersion = 32;

/** What the backend is told about this computer, at sign-in and at registration. No computer name. */
export interface DeviceInfo {
  client_device_id: string;
  platform: "windows" | "linux";
  app_version: string;
  os_version: string;
}

export async function describeDevice(clientDeviceId: string, appVersion: string): Promise<DeviceInfo> {
  const windows = process.platform === "win32";
  return {
    client_device_id: clientDeviceId,
    platform: windows ? "windows" : "linux",
    app_version: appVersion,
    os_version: (windows ? windowsVersion(release()) : await linuxVersion()).slice(0, maxOsVersion),
  };
}

/** Windows 11 still calls itself 10.0, so a device list needs the name the student knows: `11 (26100)`. */
function windowsVersion(version: string) {
  const [major, , build] = version.split(".");
  return `${Number(build) >= 22_000 ? "11" : major} (${build})`;
}

/** The distribution as `/etc/os-release` names it, such as `Ubuntu 24.04`, else the kernel version. */
async function linuxVersion() {
  const text = await readFile("/etc/os-release", "utf8").catch(() => "");
  const field = (name: string) =>
    new RegExp(`^${name}=(["']?)(.*)\\1$`, "m").exec(text)?.[2].trim() ?? "";
  return `${field("NAME")} ${field("VERSION_ID")}`.trim() || release();
}
