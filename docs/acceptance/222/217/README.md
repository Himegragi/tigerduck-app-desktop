# #217 Pen-pal pairing prompt acceptance

Built Electron dialog captures (Linux x64 under WSL, Xvfb/Openbox, fake school/backend services, synthetic signed-in student). Both say to pair on the phone and neither calls this device a Mac; there is no nickname field, import action, or pairing request, and cancelling returns to the timetable so a normal class-table image can still be imported.

| Locale | Capture |
| --- | --- |
| English | [penpal-en.png](after/penpal-en.png) — “Pair pen pals on your phone instead” |
| Traditional Chinese (zh-Hant) | [penpal-zh-Hant.png](after/penpal-zh-Hant.png) — 「請改用手機配對筆友」 |

## Mac comparison

Reference: TigerDuck App `3269d07fb1e7add46832108411d665c7555e38e6` (`E:/TigerDuck/tigerduck-app`), ADR 0004 parity.

| Mac reference | Compared behavior |
| --- | --- |
| `swift/TigerDuck/Stores/PenPalPairing.swift:5-22` (`PenPalLink`) | A pairing link is `SHARE.TIGERDUCK.APP/PENPAL/<code>`; the code is valid only at exactly 26 characters from `0123456789ABCDEFGHJKMNPQRSTVWXYZ`. Desktop validates the same host, type, length and alphabet in `src/shared/timetable-share.ts`; any other `PENPAL/` payload is damaged, exactly as the Mac maps a malformed pairing code to `.invalid`. |
| `swift/TigerDuck/Features/ClassTable/Sharing/ShareCodeReading.swift:13-18` | A recognised pairing link with a damaged code goes to `.invalid`; an unknown share type goes to `.needsUpdate`. Desktop throws `damaged` for a malformed `PENPAL/` code and keeps `newer` for other unknown types on the share host. |
| `swift/TigerDuck/Features/ClassTable/Sharing/ClassTableImportModel.swift:142` (`imageRead`) and `:295-306` (`Prompt.noPairing`) | On the Mac a valid pairing read shows the `noPairing` prompt (title `pen_pal_unavailable_mac`, no body) and never pairs; image priority is a valid class-table code, then a valid pairing, then needs-update, then invalid/no-code. Desktop mirrors that priority in `TimetableImageImport`: a valid class-table QR anywhere in the image wins, otherwise a valid pairing shows the prompt, otherwise the existing newer/damaged/unrelated messages. No pairing request is sent and no timetable is replaced. |
| `swift/TigerDuckTests/PenPalCodeSheetTests.swift:214-218` | Mac tests pin lowercase/trailing-slash/query/fragment tolerance (`PenPalPairingTests.swift:94-100`): `share.tigerduck.app/penpal/<lowercased>/` and `?openExternalBrowser=1#x` still read as pairing. Desktop upper-cases and strips query/fragment before the host check, and the system-link test covers lowercase plus a trailing slash. |

### Desktop-only wording

The Mac title, `pen_pal_unavailable_mac` (“The Mac app can't add pen pals” / 「Mac 版無法新增筆友」in the Mac app's pinned `app-translation@97a46d12`), cannot be reused here: it does not ship in this app's pinned `app-translation@9c3731a50`, naming Windows/Linux “the Mac app” would be wrong, and it gives no next step. Without a replacement the dialog could only say the code needs a newer app version (the previous behavior), leaving the student no way forward. The new pending desktop key `desktop_pen_pal_pair_on_phone` therefore states the next step in both languages (see the captures above). The submodule is not edited; the key is registered in `src/shared/localization.mts`, `scripts/localizations.mjs` (`pendingDesktopKeys`) and `scripts/pending-desktop-translations.json` (en + zh-Hant, other locales fall back to English), like the other pending desktop keys. Adding the key to `app-translation` proper is a follow-up for the catalog owners; until then the pending entry is the single source.

## Behavior covered

- Image: valid `PENPAL/` QR → phone-pairing prompt; damaged `PENPAL/SHORT` QR → damaged message; Escape, then a normal `ONE_TERM` image still previews (tests/timetable-import.spec.ts, tests/timetable-penpal-acceptance.spec.ts).
- System link (`tigerduck://share/penpal/…`): cold launch and second instance show the prompt; lowercase code with trailing slash also reads as pairing; `penpal/SHORT` shows damaged; an unknown type shows needs-update; imported timetables stay empty and no fake-server traffic contains the code or `PENPAL` (tests/timetable-import.spec.ts).
- Signed-out (#126): a pen-pal link received while signed out is held in memory only and resumes at the phone-pairing prompt after sign-in; quit-before-login discarding is unchanged (tests/timetable-link-login.spec.ts).

## Reproduce

Pinned submodules: `app-translation@9c3731a5087a51d62ff83887e0a8ebfb70e986bf`, `name-abbr@fe57526a402f0e5f57693bef3c5352cd53447c4e`. Linux Electron environment per `docs/agents/local-verification.md`; a CJK font must be available for the zh-Hant capture to render glyphs.

```sh
npm run build
npm run build:test
TIGERDUCK_217_EVIDENCE="$SCRATCH/captures" \
  bash scripts/verify-linux.sh node node_modules/@playwright/test/cli.js \
  test --workers=1 --no-deps tests/timetable-penpal-acceptance.spec.ts
npm run test:handoff -- <integration-base> \
  tests/timetable-import.spec.ts tests/timetable-link-login.spec.ts \
  tests/timetable-penpal-acceptance.spec.ts tests/timetable-share.spec.ts \
  tests/build-localizations.spec.ts tests/localization.spec.ts \
  tests/renderer-boundary.spec.ts
```
