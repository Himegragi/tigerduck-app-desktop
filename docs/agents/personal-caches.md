# Personal feature caches

Register every account-owned JSON snapshot with the main process's shared
`PersonalCaches` instance where `registerDesktopIpc` wires up features.
Use a feature-specific name such as `timetable/current.json` and pass the
feature's validator to `personalCaches.register(name, validator)`. Keep the
returned `LocalCache` instance and use its `read`, `write` and `update` methods.
The registry places snapshots under `userData/feature-cache/personal/`.
For a cache registered on demand, pass `{ releaseOnClear: true }` as the third
argument to release its name after the registry clears it. Drop the feature's
reference to that cache so it can register the same name again when needed.

Capture the current account session when starting a personal data request.
Check that the same session is still current after each awaited operation and
immediately before returning cached or fetched data or queuing a write. Sign-out
invalidates the session, drains registered caches' queued writes and clears the
personal directory, including snapshots from features that were never opened
in that run. Clear any feature-owned in-memory account data when its session
ends as well.

Use a separate `LocalCache` for account-independent data. Campus bulletins
belong to the signed-in student and backend. Register their list, taxonomy
and details under `personal/bulletins/` and drain reading history under
`personal/bulletin-history/` on sign-out. Do not display the old unowned
`feature-cache/bulletins/` snapshots or reading history.

## Notes about a TigerDuck session

Two files outside `feature-cache/` name a student ID and no password or token.
`PersonalCaches` does not register them: clearing them with the account's
snapshots would remove them while they are still needed.

- `pending-sign-out.json` is a revocation whose sign-out has not finished. A
  finished sign-out or a typed sign-in removes it. One that is left over no
  longer counts once a school sign-in is saved after it.
- `tigerduck-spent-session.json` stops a used refresh token from being sent
  again. It is removed once the session file is deleted or written over, which
  every sign-out and account change does. It stays only while the session file
  can be neither.

`departing-sessions/` also stays through a sign-out, and `PersonalCaches` does
not register it. Each file holds one signed-out session, refresh token
included, encrypted by the OS keystore. It is what lets the next launch remove
this computer from that student's devices when the sign-out's own request did
not get through or the app quit first, as Mac's `DepartingSessionKeeper` does. The file is deleted once the
backend has removed the device or refused the session, or the same student
signs in again. Without a keystore none is written, and quitting waits for the
sign-out's own request instead.

## Class table display choices

The `schedule_display` document is not a personal snapshot, so
`PersonalCaches` does not register it. It holds how the class table is drawn:
a persisted device preference with an owner, saved in
`userData/schedule-display.json` under a hash of the student ID. It stays
through ordinary sign-out, unsent changes included, for the same student's next
sign-in, as `ScheduleDisplay` and `DisplayChoicesOwner` do on the Mac
(ADR 0004, #206). Confirmed TigerDuck revocation clears that student's saved
display choices.

It resets when a different student signs in or is restored:
`ScheduleDisplayStore.adoptOwner` empties the saved document and returns the
display settings to their defaults, without waiting for the backend. A choice
is never shown or uploaded under another student.

This covers these display choices only. Every account-owned snapshot still
follows the registration and sign-out rules above.

## Course display names

Desktop reads the first release's English and Chinese fields in place. For an
old course with two aliases, it displays the nonempty alias with the newer
`editedAt` in every interface language. English wins a millisecond tie. A
cleared locale leaves the other alias eligible. With both clear, the timetable
uses the school name. Reading an old profile alone queues no edit.

Renaming updates the displayed alias's TigerSync locale. A course with no
alias uses the language of its first edit. An existing desktop `nameLocale`
keeps an edit attached to its original locale across language changes.
Restore queues an empty string for the selected locale and each other known
live alias. Both clears follow the normal retry and conflict rules.

TigerSync transports each locale separately. Desktop reads server edit clocks
at millisecond precision and uses snapshot receipt time for missing clocks.
After reconciling a snapshot with live names and no pending name edits,
desktop selects the alias by the same rule as a fresh device. Uploads and
downloads require TigerSync and Class table to be on. The Class table switch
also updates the legacy preference for syncing custom course names.
