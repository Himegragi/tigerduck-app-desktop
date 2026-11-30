# Local PR verification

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

Readiness checks both platform records and their run-specific suite reports. It requires zero Windows skips and exactly the two Linux skips for Windows DPAPI coverage. It prints the verified records when both passes observe the same completed attempts. Retry if an attempt changed during the check. Run npm run test:verifier for the focused evidence and concurrency regressions.

## Ticket handoff

From a checkout with initialized submodules and dependencies installed, pass the ticket's integration base and one or more desktop suite paths. Use the feature branch as the base when the ticket builds on that branch.

```sh
npm run test:handoff -- <base-ref> tests/course-announcements.spec.ts
```

The command requires a clean checkout with initialized submodules at their recorded commits. It checks HEAD and checkout cleanliness before and after testing, builds both Electron bundles and runs the selected files. Ordinary tests use up to two workers. Selected mouse-drag tests then run one at a time. On Linux run the command under `bash scripts/verify-linux.sh` for a private managed display. Include the command, reported commit SHA and outcome in the ticket handoff.

Selection compares HEAD with the merge base. Changes under `src/preload/` or `src/shared/`, or to `src/renderer/desktop-api.d.ts`, `src/main/renderer-session.ts` or `src/main/desktop-windows.ts`, add `tests/renderer-boundary.spec.ts`. The shared directory includes DTOs used in the desktop API. Supply exact suite paths and explicitly include every affected suite when shared test fixtures change. The command rejects additional Playwright filters so they cannot exclude the boundary suite.

Add `--list` immediately before the base to print the selection without building, or `--dev` to build and run while developing. Both include staged, unstaged and untracked paths in the selection. Use the default clean run for handoff evidence.
