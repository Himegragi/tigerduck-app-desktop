# Windows release runbook

Desktop versions start at `1.0.0` and are independent of mobile versions.
Use the version in `package.json` for the build and `v<version>` for its public release tag.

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

Use a dedicated public binary distribution repository named `Himegragi/tigerduck-desktopapp-releases`. The maintainer must create it and confirm its visibility before the first release. The source repository stays private.

For each approved release:

1. Build from the reviewed commit and record its SHA with the two verified CI artifacts.
2. In the public repository, prepare a GitHub Release with the matching desktop version tag, attach the two standalone `.exe` files, and include the [Windows installation instructions](windows-download.zh-TW.md) in the release notes.
3. After publication, open the public release page signed out of GitHub and verify that both downloads work.

The first version ships unsigned. Resolve code signing before broader promotion.
