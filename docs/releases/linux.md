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
                  → tigerduck-linux-x64 artifact → Same GitHub Release as Windows
```

Use the Linux AppImage workflow and the Windows installers workflow on the same reviewed commit. After both pass, attach the `.AppImage` from `tigerduck-linux-x64` alongside the two Windows installers on the matching `v<version>` release in `Himegragi/tigerduck-desktopapp-releases`, the public distribution repository planned in #31.
