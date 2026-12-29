# PR quality checks

Use a recursive checkout of the PR revision, Node.js 24 and `npm ci`. Run one
quality command in the PR workflow after selecting its scope (#240).

| Scope | Command | Checks |
| --- | --- | --- |
| Draft | `node scripts/check-quality.mjs draft` | Shared resources, typecheck, lint and a production build including translations and licences |
| Ready or manual full run | `node scripts/check-quality.mjs full` | All draft checks, architecture boundaries and `npm run test:verifier` |

The command keeps running independent checks after a failure and exits nonzero
if any fail. Each result appears in the log and the GitHub step summary. Rerun
the same command after correcting the input. The full profile complements the
[Windows and Linux desktop runs](local-verification.md) and package tests.

When a PR is ready for review, CI verifies both Windows installers for
Windows-specific changes and the Linux x64 AppImage for Linux-specific changes.
Shared application, build, and packaging inputs select all three targets. The
CI result reports each platform's selection and requires every selected job to
pass its existing installer or launch checks and local update test.

Changing a PR's base branch recomputes scope for the same head. Title and body
edits leave verification in progress. CI counts a screenshot as documentation
when its `.png` file sits directly in the `before` or `after` folder under
`docs/acceptance/<spec number>/<ticket number>/`. For example,
`docs/acceptance/238/254/after/en-US-query.png` qualifies. Shared packaging assets
still select all three targets.

For a rehearsal, run **Release package verification** at the selected
ref or call `release-packages.yml` with its full SHA as `head`. It always runs
Windows x64, Windows ARM64, and Linux x64 package verification. Its run is
independent of PR concurrency and produces workflow artifacts. For the release
candidate, follow the [Windows 11 runner requirements](../releases/windows.md#release-runners)
and [prepare the draft](../releases/verify-release.md#prepare-the-draft-after-transfer).

- `npm run check:resources` checks both official GitHub sources against
  `.gitmodules` and the checked-out origins. A clean submodule must match the
  gitlink in HEAD. CI obtains those commits during recursive checkout. Locally
  run `git submodule update --init --recursive` to restore a missing pin.
  An upstream branch advancing does not require a pin update.
- The resource check validates both timetable abbreviation maps. The production
  build uses the same translation generator as the app and compares esbuild's
  package inputs with the bundled licence inventory.
- `npm run check:architecture` applies the IPC registration and renderer import
  rules independently of the translation catalogue. The desktop suite also
  exercises the renderer API in Electron.

The **Live API contracts** workflow runs `npm run test:contract` on manual
dispatch. Its results are independent of the PR and desktop checks. Leave it
out of the required merge checks.
