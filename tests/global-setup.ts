export default async function globalSetup() {
  // Electron downloads its binary on first use. Initialize it before workers start.
  await import("electron");
}
