# TigerDuck Desktop

[繁體中文](README.md) · English

Sign in directly to NTUST on Windows or Linux to check your class schedule, Moodle assignments, academic transcript and announcements. No browser extension is required. Ignoring an assignment hides it from the unfinished list. Check Moodle for the actual submission status.

[Himegragi and the desktop contributors](https://github.com/Himegragi/tigerduck-app-desktop) maintain this community project independently of NTUST. It uses the official [TigerDuck](https://tigerduck.app) backend and translations. Transfer to the TigerDuck organization is pending, as is verification of desktop device support and cross-device sync on the production service. Use the mobile app for reminders and push notifications.

## Download and install

**The first stable release, v1.0.0, is still in development.** Once published, choose the file for your computer under **Assets** on the [desktop releases page](https://github.com/Himegragi/tigerduck-app-desktop/releases).

The stable app is designed to check for updates at startup, download them in the background and apply them on normal exit. **If you have `v1.0.0-test.1`, download and reinstall the stable version manually.** The old test build’s update URL no longer works.

### Windows 10 and 11

**Windows 10 remains untested.** Earlier builds were tested on Windows 11 x64 hardware and a native Windows 11 ARM64 CI runner. The Windows installers are currently **unsigned**. SmartScreen may show “Windows protected your PC” because Windows cannot verify the publisher through a signature.

1. Check **Settings → System → About → System type**. Choose `TigerDuck-Setup-1.0.0-x64.exe` for x64 or `TigerDuck-Setup-1.0.0-arm64.exe` for ARM64.
2. Open the installer. If SmartScreen appears, check that the file came from the desktop releases page above. Choose **More info → Run anyway** only if you trust the source. If device policy blocks installation, contact your administrator.
3. Launch TigerDuck from Start. To remove it, sign out first, then find TigerDuck under **Settings → Apps** and select **Uninstall**.

### Linux x64

The first release targets x64 desktops only. Linux ARM64 is unsupported. Save the AppImage in a writable folder and run these commands there.

```sh
chmod +x TigerDuck-1.0.0-linux-x86_64.AppImage
./TigerDuck-1.0.0-linux-x86_64.AppImage
```

If FUSE cannot mount the file, append `--appimage-extract-and-run` to the second command. To remove the app, sign out, quit and delete the AppImage.

## Before you sign in

- **School password.** Only the school receives your password. To sign you back in when your session expires, the app stores an encrypted copy protected by Windows DPAPI or a Linux vault such as GNOME Keyring or KWallet. On Linux without a usable secure vault, you can still sign in. The app skips saving the password and asks for it again when your session expires.
- **TigerDuck sign-in** sends your student ID, Moodle tokens and device information to the configured backend. TigerSync sends your timetable, course display names, colors and assignment ignore preferences according to your sync settings. See the [privacy policy](https://tigerduck.app/privacy-policy).
- **Local data** includes cached schedules, assignments and course materials under `feature-cache/personal/` in your user profile’s TigerDuck folder. Closing the window leaves this data in place.

### Signing out on a shared computer

Let sync finish and choose **Settings → Account → Sign out**. This removes the saved password and personal cache, including imported timetables and unsynced course edits. Remote sign-out from your phone takes effect when the desktop app reconnects and confirms revocation.

Device preferences and timetable display settings remain. If the backend has yet to remove the device, the app may temporarily keep a session encrypted by the system vault to retry on next launch. See [local data retention](docs/agents/personal-caches.md). To delete your online account, see [Delete account](https://tigerduck.app/delete-account).

## Report a desktop issue

Press `Ctrl+,` and choose **Settings → About → Feedback / Report issue**, or open [desktop Issues](https://github.com/Himegragi/tigerduck-app-desktop/issues). Include the version shown in About, your operating system, CPU architecture, steps to reproduce, expected behavior and actual result. Remove student IDs, names, tokens and other personal information before posting. Never share passwords.

## Develop and contribute

Use Git, Node.js 24 or newer and npm on a Windows or Linux x64 desktop. To reproduce a release, check out the commit listed on its release page before updating the submodules.

```sh
git clone https://github.com/Himegragi/tigerduck-app-desktop.git
cd tigerduck-app-desktop
git submodule update --init --recursive
npm ci
npm run build
npm start
```

The submodules supply the translations and course abbreviations pinned to that commit. Run `npm run package:win` on Windows to build both installers or `npm run package:linux` on Linux x64 to build the AppImage.

Find or open a desktop issue, make changes on a branch and add tests. Follow the [coding standards](CODING_STANDARDS.md) and [local verification guide](docs/agents/local-verification.md). Link the issue in your pull request and include your test environment and results.

TigerDuck Desktop uses [GNU AGPL-3.0](https://www.gnu.org/licenses/agpl-3.0.html). Third-party components retain their own licenses. See **Settings → About → Open-source licenses**.

### URLs after transfer

Once the transfer is complete, maintainers should update the downloads, issue links, source links and clone commands in both READMEs and the desktop links in About and its tests.

| Purpose | Destination after transfer |
| --- | --- |
| Downloads | `https://github.com/tigerduck-app/tigerduck-app-desktop/releases` |
| Issues | `https://github.com/tigerduck-app/tigerduck-app-desktop/issues` |
| Source | `https://github.com/tigerduck-app/tigerduck-app-desktop` |
