# #253 Account and pen pal copy

The desktop catalog has explicit values in all 51 source locales for the four notices below. US and UK English use the same wording for all four. The existing 51 sign-out translations and the approved English and Traditional Chinese wording for #217 and #218 are retained.

| Pending key | Trigger and reason |
| --- | --- |
| `desktop_school_password_not_saved` | A school sign-in succeeds without a usable OS credential store. The student needs to know that they must re-enter their password when the school session expires. Mac reads stored credentials via Keychain (Apple 4.2.17, `swift/TigerDuck/Account/AuthService.swift:160–169`). |
| `desktop_sign_out_failed` | The desktop account action reports a rejected local cleanup. The student needs the result and a next step before relying on sign-out on a shared computer. The Mac settings view invokes the school sign-out plan directly (Apple 4.2.17, `swift/TigerDuck/Platform/Mac/MacAccountSettingsView.swift:18–33`). |
| `desktop_pen_pal_pair_on_phone` | The desktop import flow recognizes a pen pal code and directs the student to their phone (#217). Mac recognizes the code and reports that it cannot do new pairing (Apple 4.2.17, `swift/TigerDuck/Features/ClassTable/Sharing/ClassTableImportModel.swift:16–25`). The official `pen_pal_unavailable_mac` names the Mac app. |
| `desktop_sync_off_pen_pals_message` | The confirmation explains that class table sharing with all pen pals pauses and existing pairings remain (#218). Mac uses `sync_off_pen_pals_message` (Apple 4.2.17, `swift/TigerDuck/Features/Settings/Components/SyncOffQuestion.swift:3–20`). The official “All pen pals will be paused.” leaves both the scope of sharing and the status of pairings implicit. |

The Apple source comparisons use `792ed2c80d52b644b22dc8e9cf93227036018a3e`. The upstream translation candidate `526fc579` has the two related sharing strings above. Three other pending entries already covered by upstream are tracked by #251.

## Upstream discussion draft

Propose these desktop-required notices to @SamWang8891 and @xinshoutw in #devs-chat before opening a translation PR. Share the trigger and proposed key for each row and ask whether to use `shared` now or adopt an agreed Windows/Linux `desktop` group. For the sharing message, ask whether to clarify the existing shared message if its callers all have the same pairing behavior. Otherwise propose adding the desktop notice with its narrower scope. The four keys and their 51 values in `scripts/pending-desktop-translations.json` are the contribution payload.

If `shared` is accepted, put the agreed keys in alphabetical order in each upstream `source/<locale>.json`. Record the intentional identical UK English wording in `config/same-as-english.json`, regenerate the backend bundle, and run the upstream key, untranslated and Python unit checks from `CONTRIBUTING.md`. Remove corresponding desktop pending entries when a compatible upstream revision ships the accepted copy.

## Owner screenshots

The English and Traditional Chinese password and sharing prompts were recaptured with successful device registration. The password examples at `57636d8b90d08022bd68cf273536dc59bd0ab4ad` also load a sample timetable and assignment. The sharing examples at `0e6a4b7d35f57d2f202083233efb1eb7be70237c` show the #249 and #250 controls with the #251 catalog. The sign-out and pairing prompts are unchanged.

Use the password-store notice and failed sign-out in `tests/account-copy-acceptance.spec.ts`, the pairing-code scan in `tests/timetable-penpal-acceptance.spec.ts`, and the sharing confirmation in `tests/pen-pal-sync-off.spec.ts`. The capture variables are `TIGERDUCK_253_EVIDENCE`, `TIGERDUCK_217_EVIDENCE`, and `T218_CAPTURES` respectively. Each scenario uses mock accounts and services.

| Trigger | English | Traditional Chinese |
| --- | --- | --- |
| Password store unavailable | [Before](before/password-storage-en.png) · [After](after/password-storage-en.png) | [Before](before/password-storage-zh-Hant.png) · [After](after/password-storage-zh-Hant.png) |
| Local sign-out cleanup fails | [Before](before/sign-out-failed-en.png) · [After](after/sign-out-failed-en.png) | [Before](before/sign-out-failed-zh-Hant.png) · [After](after/sign-out-failed-zh-Hant.png) |
| Desktop reads a pairing code | [Before](before/penpal-en.png) · [After](after/penpal-en.png) | [Before](before/penpal-zh-Hant.png) · [After](after/penpal-zh-Hant.png) |
| Student is asked to pause sharing | [Before](before/en-confirmation.png) · [After](after/en-confirmation.png) | [Before](before/zh-confirmation.png) · [After](after/zh-confirmation.png) |
