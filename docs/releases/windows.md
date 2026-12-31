# Windows release runbook

Desktop versions start at `1.0.0` and are independent of mobile versions.
Use the version in `package.json` for the build and `v<version>` for its public release tag.
[Verify the reviewed commit, version, tag and update notes](verify-release.md) before packaging a stable release for either platform.

## Build and verify

On Windows with Node.js 24 LTS, initialize the shared translations with `git submodule update --init --recursive`, then run `npm ci` and `npm run package:win`.
The command uses the lockfile's electron-builder and builds both installers in `artifacts/windows/`.
Pass `-- nsis:x64` or `-- nsis:arm64` to build one installer.
The **Windows installers** GitHub Actions workflow builds and smoke-tests each architecture and keeps the two installers as workflow artifacts.
Once the workflow is on the default branch, maintainers can dispatch it from Actions and select the ref to build.

For the first release, verify Windows 11 x64 locally and in CI, and Windows 11 ARM64 in native ARM64 CI. Repeat the affected checks after installer changes. Windows 10 remains supported. Its first-release checks may be deferred. Until tested, disclose this on both the [download page](windows-download.zh-TW.md) and in the [release notes](v1.0.0.md).

For local verification, use a clean, interactive Windows 11 machine with the matching native architecture.
Copy the corresponding installer into `artifacts/windows/` in the checkout used to build it and run the matching command.

```powershell
powershell.exe -NoProfile -File tests/windows-installer.ps1 -Architecture x64
powershell.exe -NoProfile -File tests/windows-installer.ps1 -Architecture arm64
```

Each check installs the unsigned build, verifies the version and architecture of the installed executable, opens and closes TigerDuck, and removes it using its uninstaller.

## Release runners

PRs and standalone package rehearsals use `windows-2025` for x64 and `windows-11-arm` for ARM64. For **Prepare a desktop release draft**, the organization must provide the Actions variable `WINDOWS_11_X64_RUNNER` with a single label for an approved, clean, interactive Windows 11 x64 runner with native PowerShell 7. Scope access to the transferred repository and its trusted release workflow. Keep the runner unavailable to PR workflows. Confirm the runner is online before dispatch.

Missing configuration stops preflight. The candidate jobs check the Windows edition and native architecture before checkout. If a check fails, confirm the label and machine with the organization administrator and rerun the entire release workflow at the reviewed SHA. Retain the OS and architecture log with the install and update results.

## Public GitHub Releases

After the repository transfer and feed cutover, [prepare the draft](verify-release.md#prepare-the-draft-after-transfer) for the reviewed SHA. Check both standalone `.exe` files, their `.exe.blockmap` files, `latest-x64.yml`, `latest-arm64.yml` and the [Linux assets](linux.md#release-handoff) against the draft receipt. Confirm the [Windows](windows-download.zh-TW.md) and [Linux](linux-download.zh-TW.md) installation instructions appear in the release notes.

The project owner decides when to publish the complete draft as the latest stable release. Verify the installers, AppImage and manifests can be downloaded signed out of GitHub.

The first version ships unsigned. Resolve code signing before broader promotion.

## Automatic updates

Installed Windows and Linux builds check the configured feed at startup. A verified update downloads in the background and applies on normal quit. On Linux the AppImage is replaced at its current path.

```mermaid
flowchart LR
    A["Open TigerDuck"] --> B["Check release manifest"]
    B -->|Newer version| C["Download and verify SHA-512"]
    B -->|Current version or feed error| D["Continue using installed version"]
    C -->|Download or verification error| D
    C -->|Verified| E["Apply when TigerDuck closes"]
```

The feed defaults to `https://github.com/Himegragi/tigerduck-app-desktop/releases/latest/download/`. GitHub resolves it to the latest stable release and skips drafts and prereleases, so `v1.0.0-test.1` never reaches the feed. The feed returns 404 until the first stable release, and installed builds keep working. Every stable release needs all three manifests, because a missing one stops update checks on that platform.

Builds from `v1.0.0-test.1` embed an older feed URL that does not exist. Reinstall them by hand from the first stable release.

To use another HTTPS feed, pass its base URL to the packaging command. The URL is embedded in the package.

```powershell
npm run package:win -- nsis:x64 --config.publish.url=https://updates.example.org/desktop/
```

Without a usable cached blockmap, Windows updates from `releases/latest/download/` fall back to a full download. electron-updater 6.8.12 (`Provider.getBlockMapFiles`) requests the installed version's blockmap under the same feed URL, and that URL serves only the newest release's assets. A differential download in this case needs the installed version's blockmap attached to the new release.

To verify the update flow on a native Windows runner, run `npm run build` followed by `node tests/packaged-updates.mjs`. The test uses unsigned installers, a temporary install directory, and the real `%LOCALAPPDATA%` NSIS updater cache under a unique package name. The loopback feed first serves the new installer with one byte changed, and TigerDuck must refuse it, stay on the installed version and accept the correct file on the next check. It then serves both blockmaps for the differential case and returns 404 for the old blockmap in the full-download case, matching the production `releases/latest/download/` feed. Both cases reuse the same two built packages.
