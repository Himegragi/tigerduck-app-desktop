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
