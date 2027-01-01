# Local PR verification

Use `npm run test:affected` in an initialized checkout to run changed desktop specs and the specs mapped to changes in the preload, desktop API, school HTML parsing and ranking fixtures. On Linux the command starts the managed X11 display automatically when it runs tests.

The default compares the working tree to HEAD, including untracked files. Use `-- --staged` to select from the index and `-- --range <base>...<head>` to select from the range endpoint. Add `--list` after `--` to see the selection without building or starting a display. Electron always runs from the working tree, so staged and range runs require the checkout's test inputs to match the selected state. Selection checks changed submodule commits and skips inspection of dirty files inside submodules.

The runner lists changes with incomplete mappings, such as shared fixtures, build configuration and deleted specs. It runs the selected specs when possible and exits with an error when coverage is incomplete. Run `npm test` on Windows or `bash scripts/verify-linux.sh npm test` on Linux for the full desktop suite. Full PR verification uses the commands below.

Use a clean checkout of the full PR head on each supported platform. Disable sparse checkout and clear skip-worktree and assume-unchanged index flags in the checkout and its submodules. Use native Node.js 24 or newer, npm and Git, and initialize the pinned submodules before installing dependencies. Each checkout needs its own node_modules and writable build and test directories.

On Linux use an x64 Linux environment with Bash, the Electron system libraries, Xvfb, xauth, Openbox and xprop. On Ubuntu the display tools come from the xvfb, xauth, openbox and x11-utils packages. Provide them in the runner image or on its PATH before starting. A user-local extraction of these packages also works when its shared libraries are on LD_LIBRARY_PATH and its usr/share is on XDG_DATA_DIRS. In WSL, check that node -p process.platform prints linux and that npm uses that installation. The test command checks the Electron runtime, starts a private X11 display, and waits for Openbox to manage it. Windows needs x64 Node.js and an interactive desktop available to Electron.

Run these commands in each checkout, using an evidence directory outside both repositories. Give both platforms paths to the same live evidence directory so readiness can see reruns and interruption locks. Both suites can run concurrently.

```sh
git submodule update --init --recursive
npm run verify:local -- <evidence-directory>
```

The runner records the OS, architecture, Node and Electron versions, SHA and stage results. Each attempt runs npm ci with development and native optional dependencies, then checks the installed Electron runtime against the lockfile. It typechecks, lints and invokes npm test with the production and test builds and full desktop Playwright suite. It rejects focused tests, uses two workers and lists skipped and failed cases. Live external API contracts have their own test:contract command. The platform record is replaced at the start of every attempt. A lock marks an active or interrupted run. After confirming an interrupted runner has stopped, delete its platform JSON before removing its empty lock directory, then rerun that platform.

From a clean checkout at the current PR head, supply its full 40-character SHA. Refresh this SHA from the PR before each readiness decision.

```sh
npm run verify:ready -- <evidence-directory> <current-PR-head-SHA>
```

Readiness checks both platform records and their run-specific suite reports. It requires zero Windows skips and exactly the two Linux skips for Windows DPAPI coverage. It prints the verified records when both passes observe the same completed attempts. Retry if an attempt changed during the check. Run `npm run test:verifier` for the evidence, concurrency and affected selection regressions.

## Full verification in CI

Call `.github/workflows/full-verification.yml` as a reusable workflow from the full-check job. Set its `head` input to the full PR head SHA for PR runs or to the selected commit SHA for manual and release runs. The caller controls when full verification applies.

Each platform runs `npm run verify:ci -- <evidence-directory> <head>`. This uses the local full-run verifier, checks the selected checkout SHA before installing dependencies, and configures the Electron sandbox on the hosted Linux runner after installation. The final job downloads both platform records and invokes `verify:ready` at that same SHA. Rerun all jobs to produce both platform records within the same workflow attempt.

Everyday commits carry no skip-CI marker such as `[skip ci]`. An exception needs the owner's explicit consent.

## CI failure evidence

Each Windows and Linux CI attempt uploads its own `playwright-<os>-<run>-attempt-<attempt>` progress artifact. The JSON lines show the commit, platform, test names, worker, retry, status, duration and any reported failure lines in the test's source file. Compare start and end events for each test and worker to see what was still running when a job stopped. A missing run-end event means the reporter did not finish. The workflow step also streams the same events, so check its log if cancellation prevents the upload. Failures before Playwright starts appear in the workflow step log.

Check `failures` on a test-end event or `failure` on a runner-error event for a category and, when available, a project-relative source location. A fixture can fail outside the test file, leaving `failureLines` empty. Unrecognized errors use the category `unknown`.

The artifact omits test output, error messages, raw stacks, screenshots and traces. Keep personal data and credentials out of test names. Save the original attempt when diagnosing a failure and compare it with the separate artifact from the rerun. The desktop suites for backend switching and session revocation use mock services. Live contracts run separately with `npm run test:contract`.

## Ticket handoff

From a checkout with initialized submodules and dependencies installed, pass the ticket's integration base and one or more desktop suite paths. Use the feature branch as the base when the ticket builds on that branch.

```sh
npm run test:handoff -- <base-ref> tests/course-announcements.spec.ts
```

The command requires a clean checkout with initialized submodules at their recorded commits. It checks HEAD and checkout cleanliness before and after testing, builds both Electron bundles and runs the selected files. Ordinary tests use up to two workers. Selected mouse-drag and system clipboard tests then run one at a time. On Linux run the command under `bash scripts/verify-linux.sh` for a private managed display. Include the command, reported commit SHA and outcome in the ticket handoff.

Selection compares HEAD with the merge base. Changes under `src/preload/` or `src/shared/`, or to `src/renderer/desktop-api.d.ts`, `src/main/renderer-session.ts` or `src/main/desktop-windows.ts`, add `tests/renderer-boundary.spec.ts`. The shared directory includes DTOs used in the desktop API. Supply exact suite paths and explicitly include every affected suite when shared test fixtures change. The command rejects additional Playwright filters so they cannot exclude the boundary suite.

Add `--list` immediately before the base to print the selection without building, or `--dev` to build and run while developing. Both include staged, unstaged and untracked paths in the selection. Use the default clean run for handoff evidence.

## Shared resource pull requests

Dependabot checks `app-translation` and `name-abbr` weekly from the default branch and proposes each changed gitlink in its own pull request. The **Check pinned resource updates** step in CI lists the base and candidate pins with the affected behavior and checks. The pull request's **Checks** tab links to the workflow summary and the Windows and Linux results.

Before adopting a translation pin, review the catalog changes and remove temporary desktop entries once the upstream catalog supplies the same key and purpose across source locales. For abbreviation pins, review the course and classroom changes alongside the timetable tests, which include lookups that preserve the original text. Require passing desktop CI and maintainer review before merging. A failed candidate can be corrected in its pull request or closed while the default branch retains its established pin. The Mac 4.2.17 feature baseline continues to be the release comparison point.

Run `node --test scripts/resource-updates.test.mjs` to rehearse resource checks with local candidates. From a candidate checkout, `node scripts/resource-updates.mjs <full-base-SHA>` prints the same pin summary and runs the resource-specific checks.
