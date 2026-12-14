# #218 Pen-pal pause confirmation acceptance

Built Electron captures (Linux x64 under WSL, Xvfb/Openbox, fake school/backend services, synthetic signed-in student with one pen pal). Turning TigerSync off on the last sharing device asks first; cancelling keeps the switch on and the pen pal listed; confirming turns the switch off after the backend took the change (pen pals are paused, not unpaired); turning sync back on refetches the pen pal list and the same pairing is drawn again.

| Stage | English | Traditional Chinese |
| --- | --- | --- |
| Before | [en-before.png](before/en-before.png) | [zh-before.png](before/zh-before.png) |
| Confirmation | [en-confirmation.png](after/en-confirmation.png) — “Turn off Sync course information?” / “All pen pals will be paused.” | [zh-confirmation.png](after/zh-confirmation.png) — 「關閉「同步課程資訊」？」/「所有筆友會暫停。」 |
| Cancelled | [en-cancelled.png](after/en-cancelled.png) | [zh-cancelled.png](after/zh-cancelled.png) |
| Confirmed | [en-confirmed.png](after/en-confirmed.png) | [zh-confirmed.png](after/zh-confirmed.png) |
| Restored | [en-restored.png](after/en-restored.png) | [zh-restored.png](after/zh-restored.png) |

## Mac comparison

Reference: TigerDuck App `3269d07fb1e7add46832108411d665c7555e38e6` (`E:/TigerDuck/tigerduck-app`), ADR 0004 parity.

| Mac reference | Compared behavior |
| --- | --- |
| `swift/TigerDuck/Features/Settings/Components/SyncOffQuestion.swift:28-33,62-70` | `isLastSharingDevice` is the backend's `last_sharing_device`; `nil` (the backend did not say, or the read failed) also asks. Only `false` turns off without a question, and only with pen pals. Desktop reads the same field through `PenPalTimetables.isLastSharingDevice` and the `penPalLastSharingDevice` IPC; a read failure returns `null` and asks. |
| `swift/TigerDuck/Features/Settings/Components/SyncOffQuestion.swift:62-70` read window | While the answer is read the switch shows off; turning it back on cancels the read and asks nothing. Desktop shows the reading switch off (`reading` state) and cancels on turn-back-on; the late-answer test covers it. |
| `swift/TigerDuck/Features/Settings/Components/SyncOffQuestion.swift` alert (title `sync_off_pen_pals_title`, message `sync_off_pen_pals_message`, destructive `action_turn_off`, cancel `action_cancel`; failure alert `error_network_unavailable` + `action_confirm`) | Desktop shows the same alert (`SyncOffAlert`/`SyncOffFailedAlert`), naming the switch that was turned: TigerSync by `sync_courses_toggle`, Synced content by `sync_content_nav_label`, All courses by `sync_content_class_table_all` (`Platform/Mac/MacTigerSyncSettingsView.swift:49-56,168` binds all three entry points the same way). Cancel (button or Escape) changes no setting and sends nothing. A failed send shows the network alert and the switch stays on. |
| `swift/TigerDuck/Backend/Push/PushRegistrationService.swift:187-208` (`confirmOff`) | The backend takes the change first — `cloud_sync_enabled=false` for TigerSync, `sync_courses=false` for courses — and only then does the local switch go off; a refusal or a still-on answer throws and leaves the switch on. Desktop `TigerSyncCoordinator.confirmOff` sends one device-preferences PATCH with the new values, checks a boolean answer field when the backend sends one, and writes the local setting only after success; the sent values are marked reported so the confirming PATCH is the only send. |
| `swift/TigerDuck/Platform/Mac/MacTigerSyncSettingsView.swift:49-56,168` + `SyncOffQuestion.readPenPals` | Turning sync back on re-reads the pen pal list. Desktop's existing preference-change path already requests a TigerSync pass, whose pen pal refresh refetches the list; the pairing itself is never ended by turning sync off (the cached pen pal is only not drawn while sync is off, #216). |

### Desktop-only notes

- The alert keys (`sync_off_pen_pals_title`, `sync_off_pen_pals_message`, `action_turn_off`) ship in the Mac app's pinned `app-translation@97a46d12` but not in this app's pinned `app-translation@9c3731a50`. They are registered as pending desktop keys (`src/shared/localization.mts`, `scripts/localizations.mjs`, `scripts/pending-desktop-translations.json` with the Mac wording for en/zh-Hant/zh-Hans; other locales fall back to English), like `bulletin_sign_in_required_message`. The submodule is not edited. Because the older pin carries “Turn off” for an unrelated library-flip string, the duplicate-wording guard in `scripts/localizations.mjs` exempts these Mac-shipped names; when the pin catches up, the shipped values win and the pending entries are inert.
- The backend answer check accepts an absent field (the fake and older backends answer `{}`) but rejects a boolean field that is not `false`, as Mac rejects a still-on answer. This is the one deliberate leniency versus Mac's strict equality.
- No pairing management is offered: there is no way to pair, unpair, or edit an individual pen pal's sharing grants here (#217/#219 territory).

## Behavior covered

- Last sharing device (`last_sharing_device: true`): TigerSync off asks; Cancel keeps the switch on, sends no preferences PATCH, and the pen pal stays listed; Confirm sends exactly one preferences PATCH with `cloud_sync_enabled: false`, the switch goes off, and the pen pal is paused (not drawn, still cached); turning TigerSync back on refetches the list and draws the same pairing again.
- Not the last device (`last_sharing_device: false`): All courses turns off without a question, one PATCH with `sync_courses: false`.
- Backend silent (field omitted): Synced content asks, named by `sync_content_nav_label`; Cancel keeps course sync on and sends nothing.
- Backend failure on confirm (500): the switch stays on, the `error_network_unavailable` alert shows, no local setting changes, and the pen pal stays listed.
- No pen pals, turning back on while the answer is read, and switching account while asked (the question is gone for the new account and sends nothing for the old one) are covered too. Ordinary imported copies are unaffected (#216 tests).

## Reproduce

Pinned submodules: `app-translation@9c3731a5087a51d62ff83887e0a8ebfb70e986bf`, `name-abbr@fe57526a402f0e5f57693bef3c5352cd53447c4e`. Product commit: the parent of the commit that adds this folder. Linux Electron environment per `docs/agents/local-verification.md`; a CJK font must be available for the zh-Hant captures (the capture run used the task scratch fontconfig at `/tmp/agent-scratch/tigerduck-desktopapp/spec222-1214/zh.conf`, without touching user fonts).

```sh
npm run build
npm run build:test
FONTCONFIG_FILE=/tmp/agent-scratch/tigerduck-desktopapp/spec222-1214/zh.conf \
T218_CAPTURES="$SCRATCH/captures" \
  bash scripts/verify-linux.sh node node_modules/@playwright/test/cli.js \
  test --workers=1 --no-deps tests/pen-pal-sync-off.spec.ts --grep 'cancelling keeps|Traditional Chinese'
npm run test:handoff -- <integration-base> \
  tests/pen-pal-sync-off.spec.ts tests/pen-pals.spec.ts \
  tests/tigersync-settings.spec.ts tests/tigersync-status.spec.ts \
  tests/renderer-boundary.spec.ts
```
