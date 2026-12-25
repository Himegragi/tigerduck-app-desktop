# Linux AppImage

Download the `TigerDuck-<version>-linux-x86_64.AppImage` asset from the same GitHub Release as the Windows installers. On an x64 Linux desktop, make the download executable and open it. For version 1.0.0, run these commands from your downloads directory.

```sh
chmod +x TigerDuck-1.0.0-linux-x86_64.AppImage
./TigerDuck-1.0.0-linux-x86_64.AppImage
```

If your environment cannot mount the AppImage through FUSE, run `./TigerDuck-1.0.0-linux-x86_64.AppImage --appimage-extract-and-run`.

## Build and verify

Build on x64 Linux with Node.js 24 LTS.

```sh
git submodule update --init --recursive
npm ci
npm run package:linux
xvfb-run -a bash tests/linux-appimage.sh artifacts/linux/TigerDuck-1.0.0-linux-x86_64.AppImage
```

Use the version from `package.json` in the smoke-test path. On Ubuntu 24.04, the smoke test uses `dbus-x11`, `fuse3`, `gnome-keyring`, `libsecret-1-0`, `xauth`, and `xvfb`. It opens TigerDuck in isolated sessions with and without an unlocked GNOME Keyring.

## Release handoff

```text
Reviewed commit → Linux AppImage workflow → Launch in both keyring sessions
                  → Verify updating → AppImage and manifest → Same GitHub Release as Windows
```

Use the Linux AppImage workflow and the Windows installers workflow on the same reviewed commit. After both pass, attach the `.AppImage` and `latest-linux.yml` from `tigerduck-linux-x64` to the same `v<version>` release as the [Windows assets](windows.md#public-github-releases).

To verify updates with two local AppImages, run `npm run build` followed by `xvfb-run -a node tests/packaged-updates.mjs`. The test verifies the newer version launches from the original AppImage path.

To package against another HTTPS feed, run `npm run package:linux -- --config.publish.url=https://updates.example.org/desktop/`.

### Timetable share links

The AppImage desktop entry advertises `x-scheme-handler/tigerduck` and passes the URL to TigerDuck.
Opening a `tigerduck://share/...` link requires a desktop integration tool to install that entry
and associate the scheme with it. Running the standalone AppImage alone leaves registration
up to the user's desktop environment.
