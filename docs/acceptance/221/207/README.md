# #207 Sync status acceptance

The before build is desktop `76553eafc03404167502a7082eae50874f5ee379` with the capture spec applied. The after build is the combined #221 product at `0793c95812299b1207f5a3e27c3547101317db54`, including #224 and #225 and the W1 fix for a late-finishing global refresh part starting a second TigerSync pass. It was regenerated on that product after the earlier approved combined capture at `3df810faa03d036ace9dbc51ba62c0a79ab0bbf7`; all 14 accessibility JSON files are identical to that capture (focus, geometry, scroll and descriptions unchanged, overlapping Moodle and TigerSync loads still concurrent), and the PNG differences are only the time-dependent Home greeting and next-class countdown block and small progress-bar rasterization points. Both use built Electron on Linux x64 under WSL with Xvfb and Openbox, with English and light appearance. The tests use loopback school, Moodle and TigerDuck services with synthetic accounts, classes, grades and bulletins.

## Screenshots and accessibility

Each JSON file includes the indicator's Chromium accessibility role and name, accessible description, animation and focused element. Bounds are CSS pixels relative to the viewport.

| Screen and state | Before | After |
| --- | --- | --- |
| Home, overlapping Moodle and TigerSync requests | [Image](before/global-loading.png) · [Accessibility](before/global-loading.json) | [Image](after/global-loading.png) · [Accessibility](after/global-loading.json) |
| Home, reduced motion | [Image](before/global-reduced-motion.png) · [Accessibility](before/global-reduced-motion.json) | [Image](after/global-reduced-motion.png) · [Accessibility](after/global-reduced-motion.json) |
| Home, TigerSync failure with Moodle success | [Image](before/global-failed.png) · [Accessibility](before/global-failed.json) | [Image](after/global-failed.png) · [Accessibility](after/global-failed.json) |
| Home, recovered | [Image](before/global-recovered.png) · [Accessibility](before/global-recovered.json) | [Image](after/global-recovered.png) · [Accessibility](after/global-recovered.json) |
| Scores, loading | [Image](before/scores-loading.png) · [Accessibility](before/scores-loading.json) | [Image](after/scores-loading.png) · [Accessibility](after/scores-loading.json) |
| Scores, invalid transcript | [Image](before/scores-failed.png) · [Accessibility](before/scores-failed.json) | [Image](after/scores-failed.png) · [Accessibility](after/scores-failed.json) |
| Scores, recovered | [Image](before/scores-recovered.png) · [Accessibility](before/scores-recovered.json) | [Image](after/scores-recovered.png) · [Accessibility](after/scores-recovered.json) |
| Information System, loading | [Image](before/information-loading.png) · [Accessibility](before/information-loading.json) | [Image](after/information-loading.png) · [Accessibility](after/information-loading.json) |
| Information System, disconnected | [Image](before/information-failed.png) · [Accessibility](before/information-failed.json) | [Image](after/information-failed.png) · [Accessibility](after/information-failed.json) |
| Information System, recovered | [Image](before/information-recovered.png) · [Accessibility](before/information-recovered.json) | [Image](after/information-recovered.png) · [Accessibility](after/information-recovered.json) |
| Announcements, Refresh focused | [Image](before/bulletin.png) · [Accessibility](before/bulletin.json) | [Image](after/bulletin.png) · [Accessibility](after/bulletin.json) |
| Announcements, Shift+Tab from Refresh | [Image](before/bulletin-shift-tab.png) · [Accessibility](before/bulletin-shift-tab.json) | [Image](after/bulletin-shift-tab.png) · [Accessibility](after/bulletin-shift-tab.json) |
| Class table, Refresh focused | [Image](before/timetable.png) · [Accessibility](before/timetable.json) | [Image](after/timetable.png) · [Accessibility](after/timetable.json) |
| Class table, Shift+Tab from Refresh | [Image](before/timetable-shift-tab.png) · [Accessibility](before/timetable-shift-tab.json) | [Image](after/timetable-shift-tab.png) · [Accessibility](after/timetable-shift-tab.json) |

- During loading, the accessible **Sync status** element changes from a button to a status with the **Syncing…** description. The ring stays visible with reduced motion and its animation changes from `sync-status-spin` to `none`. Moodle stays pending after TigerSync fails, so progress remains visible until Moodle settles.
- On failure, Shift+Tab from Refresh reaches **Sync status**, described as **Failed**. Enter opens Home details, Space opens Scores and Information System details, and Escape closes each panel with focus on its trigger. The failure mark has an exclamation point in both color schemes. Successful reads and fresh cached scores after relaunch leave no indicator in the accessibility tree. Signed-out screens also omit it.
- Announcements retains the measured Refresh and Mark all as read positions. Class table retains the measured Refresh, Semester and Add class table positions. At idle, Shift+Tab from Refresh reaches Settings directly. Tab returns to Refresh.
- The owner approved the keyboard order and scrolling at `1f4d2554b970a72e1fa98e251e72dec490dfefcf`. On the combined product at 1050 × 700, Shift+Tab from Class table Refresh still moves focus to Settings and scrolls down 97 CSS pixels. Tab returns to Refresh. Announcements still moves focus without scrolling. The two keyboard captures and their control bounds match the approved captures.
- Separate Electron tests cover retry waits on Home for Moodle and full TigerSync reads, on Calendar for school events, and on Class table, Scores and Information System for school data. Progress stays visible during each wait. Refresh ends the wait without restarting the work, and a terminal failure makes the relevant details available.
- The combined capture was made later in the day. Its Home greeting and next-class countdown reflect that time. The native progress bars on Scores and Information System were captured at different points in their animations. The Scores failure capture has a small toolbar rasterization difference with matching control bounds and focus.

## Mac comparison

The reference is TigerDuck App `3269d07fb1e7add46832108411d665c7555e38e6`. [ADR 0004](../../../../docs/adr/0004-match-the-mac-app.md) sets the student-visible parity rule.

| Reference path under `swift/TigerDuck/` | Compared behavior |
| --- | --- |
| `UI/SharedUI/SyncStatusDot.swift`, `UI/SharedUI/SyncStatusMark.swift` | Idle and success are quiet. Loading shows progress, and a settled failure exposes the detail popover. Mac has a differentiated failure glyph when its system setting is enabled. Desktop draws that distinction for every failure. The ticket reserves popover interaction for the failure mark, so desktop exposes progress without an action even when another source has already failed. |
| `Platform/Mac/MacRootView.swift`, `Platform/Mac/MacBulletinsView.swift` | The global toolbar uses page-specific sources. Announcements uses its backend row and last bulletin update. |
| `Platform/Mac/MacScoreView.swift`, `Features/Score/ScoreViewModel.swift` | Score status tracks the grade system and keeps the last successful update available in failure details. The transcript and refresh controls remain available as before. |
| `Features/InformationSystem/InformationSystemView.swift`, `Features/InformationSystem/InformationSystemViewModel.swift` | The page's local load drives progress. Failure leaves the explanatory content and Retry action. The details include a last update only after a successful read. |

## Reproduce

Use the pinned submodules `app-translation@9c3731a5087a51d62ff83887e0a8ebfb70e986bf` and `name-abbr@fe57526a402f0e5f57693bef3c5352cd53447c4e`. Use the prepared Linux Electron environment from [local verification](../../../agents/local-verification.md) and set `SCRATCH` to a writable absolute task folder outside the checkout.

In the candidate checkout, save the capture spec patch for the baseline. Then build and capture the candidate.

```sh
base=76553eafc03404167502a7082eae50874f5ee379
git diff --binary "$base" HEAD -- tests/sync-status-acceptance.spec.ts > "$SCRATCH/capture-spec.patch"
npm run build
npm run build:test
TIGERDUCK_SYNC_EVIDENCE="$SCRATCH/after" \
  bash scripts/verify-linux.sh node node_modules/@playwright/test/cli.js \
  test --workers=1 --no-deps tests/sync-status-acceptance.spec.ts
```

In a disposable baseline checkout at `76553eafc03404167502a7082eae50874f5ee379`, apply only that test patch. Capture mode checks the legacy behavior while recording the same scenarios.

```sh
git apply "$SCRATCH/capture-spec.patch"
npm run build
npm run build:test
TIGERDUCK_SYNC_EVIDENCE="$SCRATCH/before" TIGERDUCK_SYNC_EVIDENCE_BEFORE=1 \
  bash scripts/verify-linux.sh node node_modules/@playwright/test/cli.js \
  test --workers=1 --no-deps tests/sync-status-acceptance.spec.ts
```
