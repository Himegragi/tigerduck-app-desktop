# Local PR verification

For a focused local run in an initialized checkout, use `npm run test:affected`. It runs changed desktop specs and the specs mapped to changes in the preload, desktop API and transcript code or ranking fixtures. By default it checks the working tree against HEAD and includes untracked files. Use `-- --staged` for the index, `-- --range <base>...<head>` for a branch diff, and `-- --list` to see the selection without building. On Linux, prefix the command with `bash scripts/verify-linux.sh`. Full PR verification uses the commands below.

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
