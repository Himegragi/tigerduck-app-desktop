# Personal feature caches

Register every account-owned JSON snapshot with the main process's shared
`PersonalCaches` instance where `registerDesktopIpc` wires up features.
Use a feature-specific name such as `timetable/current.json` and pass the
feature's validator to `personalCaches.register(name, validator)`. Keep the
returned `LocalCache` instance and use its `read`, `write` and `update` methods.
The registry places snapshots under `userData/feature-cache/personal/`.

Capture the current account session when starting a personal data request.
Check that the same session is still current after each awaited operation and
immediately before returning cached or fetched data or queuing a write. Sign-out
invalidates the session, drains registered caches' queued writes and clears the
personal directory, including snapshots from features that were never opened
in that run. Clear any feature-owned in-memory account data when its session
ends as well.

Use a separate `LocalCache` for account-independent data. The public bulletin
feed uses `userData/feature-cache/bulletins/` and stays available after sign-out.
Bulletin reading history uses its existing separate store and is cleared on
sign-out.
