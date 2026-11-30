# Local PR verification

Use a clean checkout of the full PR head on each supported platform. Use native Node.js 24 or newer, npm and Git, and initialize the pinned submodules before installing dependencies. Each checkout needs its own node_modules and writable build and test directories.

On Linux use an x64 Linux environment with Bash, the Electron system libraries, Xvfb, xauth, Openbox and xprop. On Ubuntu the display tools come from the xvfb, xauth, openbox and x11-utils packages. Provide them in the runner image or on its PATH before starting. A user-local extraction of these packages also works when its shared libraries are on LD_LIBRARY_PATH and its usr/share is on XDG_DATA_DIRS. In WSL, check that node -p process.platform prints linux and that npm uses that installation. The test command checks the Electron runtime, starts a private X11 display, and waits for Openbox to manage it. Windows needs an interactive desktop available to Electron.

Run these commands in each checkout, using an evidence directory outside both repositories. Use an absolute directory accessible to both platforms or collect the two platform JSON files from the same verification round afterward.

```sh
git submodule update --init --recursive
npm ci
npm run verify:local -- <evidence-directory>
```

The runner records the OS, architecture, Node and Electron versions, SHA and stage results. It typechecks, lints and invokes npm test with the production and test builds and full desktop Playwright suite. It rejects focused tests, uses two workers and lists skipped and failed cases. Live external API contracts have their own test:contract command. The platform record is replaced at the start of every attempt. A lock marks an active or interrupted run. After confirming an interrupted runner has stopped, remove its empty lock directory and rerun that platform.

From a clean checkout at the current PR head, supply its full 40-character SHA. Refresh this SHA from the PR before each readiness decision.

```sh
npm run verify:ready -- <evidence-directory> <current-PR-head-SHA>
```

Readiness prints each available platform record, including skips, and exits unsuccessfully for missing, interrupted, failing or mismatched evidence. Read the skipped titles when reviewing platform coverage.
