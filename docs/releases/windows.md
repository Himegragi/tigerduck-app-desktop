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

Before releasing, run the smoke test on clean, interactive Windows 10 and Windows 11 machines for each native architecture.
Copy the corresponding installer into `artifacts/windows/` in the checkout used to build it and run the matching command.

```powershell
powershell.exe -NoProfile -File tests/windows-installer.ps1 -Architecture x64
powershell.exe -NoProfile -File tests/windows-installer.ps1 -Architecture arm64
```

Each check installs the unsigned build, verifies the version and architecture of the installed executable, opens and closes TigerDuck, and removes it using its uninstaller.

## Public GitHub Releases

Releases are published in this public code repository, `Himegragi/tigerduck-app-desktop`.

For each approved release:

1. Build from the reviewed commit and record its SHA with the two verified CI artifacts.
2. Prepare a draft GitHub Release whose `v<version>` tag targets the reviewed commit. Attach both standalone `.exe` files with their `.exe.blockmap` files and the generated `latest-x64.yml` and `latest-arm64.yml` manifests. Attach the [Linux assets](linux.md#release-handoff) to the same release. Include the [Windows](windows-download.zh-TW.md) and [Linux](linux-download.zh-TW.md) installation instructions in the release notes.
3. Publish the complete release as the latest stable release, not as a prerelease. Verify the installers, AppImage, and manifests can be downloaded signed out of GitHub. Keep the builder-generated asset names and bytes so the paths and SHA-512 checksums in the manifests match.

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

To verify the update flow on a native Windows runner, run `npm run build` followed by `node tests/packaged-updates.mjs`. The test uses unsigned installers, a temporary install directory, and the real `%LOCALAPPDATA%` NSIS updater cache under a unique package name. A loopback feed serves both blockmaps for the differential case and returns 404 for the old blockmap in the full-download case, matching the production `releases/latest/download/` feed. Both cases reuse the same two built packages.
