# Windows signing and update acceptance

The first stable release uses the unsigned NSIS build in `packaging/windows.yml`. The Windows installers workflow checks the unsigned installer and exercises local packaged updates on native x64 and ARM64. Promotion requires the separate acceptance run below after the project owner approves a publisher.

## Prepare the signed candidate

1. Record the approved publisher name, source commit, versions, and runner architecture. Use an isolated release environment for signing. Keep signing credentials and private material out of source control, logs, test fixtures, and release assets.
2. In the signed release configuration, enable executable signing and Windows update signature verification. Set the expected publisher explicitly in the Windows packaging configuration and inspect the packaged `resources/app-update.yml` to confirm it contains that publisher. Confirm the app and NSIS installer both report a valid Authenticode signature from the approved publisher on each architecture.
3. Build a lower signed version and a higher candidate on each native architecture. Adapt the isolated feed and installed-version checks in `tests/packaged-updates.mjs` for this run. Keep the normal CI fixtures unsigned. Use disposable installs, updater caches, and synthetic profile data.

## Exercise the updater

Run every row on native Windows x64 and ARM64. Start each row from a fresh lower signed installation. For rejection cases publish a manifest with the actual candidate size and checksum so that the download reaches the signature check. Use a complete download for these cases to isolate signature verification.

| Candidate | Expected outcome after normal quit and restart |
| --- | --- |
| Valid signature from the approved publisher | The update installs, About shows the higher version, and the installed executable has a valid signature from the approved publisher. |
| Unsigned installer | The updater rejects the installer and reports the verification failure. The lower version still launches and retains the test profile. |
| Valid signature from a different publisher | The updater rejects the publisher mismatch. The lower version still launches and retains the test profile. |

## Verify migration from the unsigned release

Use manual installation from the official release page as the proposed trust transition. Install the actual unsigned first stable release, create synthetic profile data, and close the app. Verify the downloaded signed installer in Windows file properties against the approved publisher, then try installing over the existing app. Record whether the app opens at the signed version and preserves the profile. If in-place installation fails, test uninstall and reinstall separately and record the effect on local data before documenting that route. Repeat on both architectures and verify a subsequent signed update using the first row above.

After the run, update the Windows download instructions with the tested migration route, verified publisher, and any limitations. Keep the SmartScreen disclosure for unsigned release downloads.

## Evidence to retain

Record the full candidate commit, source and destination versions, Windows build and architecture, artifact checksums, public signature status and publisher, updater outcome, and version observed after restart. Save sanitized updater diagnostics for both rejection cases. Record the migration outcome and profile retention for each architecture.

Status: pending owner approval and a signed candidate. This plan records the scenarios required for promotion.
