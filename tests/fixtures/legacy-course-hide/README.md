# Legacy course hide

The two checked-in files are output from the cache writers at commit `2e0d0145d936b609c89b6e0289e621ab2869fac6`, the predecessor of `79088a25`. An uploaded hide and a local-only hide can produce identical manual-course and course-progress files. The desktop tests load these bytes and supply either a re-added server course or a matching hide tombstone.

The replay runs the historical `TigerSyncSettings`, `TigerSyncCoordinator`, `CourseSync`, `ManualCourses`, client pull logic and on-disk `LocalCache` writer. It fixes the clock and supplies synthetic device registration, authentication, online status and sync responses. Both histories start with cloud sync, courses and course names enabled. Course colors and assignment sync are disabled.

| Time (UTC, 2025-01-01) | Uploaded hide | Local-only hide |
| --- | --- | --- |
| 00:00:00 | Read an empty roster at revision 0. | Read a hide tombstone at revision 0. |
| 00:00:01 | Hide the school course. The server accepts the DELETE and the writer clears the pending timestamp. | Turn off course sync, leaving names enabled. The coordinator registers the changed preferences. Hide the same course locally. |
| 00:00:02 | A course change triggers a full pull at revision 1 containing the hide tombstone. | An assignment-only change in the incremental feed advances the course revision to 1. The course writer copies the old roster. |

To reproduce, use Bash, Git with the historical commit available, Node 24, and the current project's locked npm dependencies installed with `npm ci` (including esbuild and its native binary for your platform). Set `scratch` to an empty task directory and run from the repository root. The Electron shim supplies the coordinator's online status.

```sh
set -eu
fixture="$PWD/tests/fixtures/legacy-course-hide"
deps="$PWD/node_modules"
git archive 2e0d0145d936b609c89b6e0289e621ab2869fac6 | tar -x -C "$scratch"
cp "$fixture/replay.mjs" "$scratch/"
cd "$scratch"
printf 'export const net = { isOnline: () => true };\n' > online.mjs
NODE_PATH="$deps" "$deps/.bin/esbuild" replay.mjs --bundle --platform=node --format=esm --alias:electron=./online.mjs --outfile=replay-bundled.mjs
node replay-bundled.mjs "$fixture"
```

The replay checks the registered preferences, DELETE count, incremental reads and full pulls. It compares each history's two output files directly against the corresponding checked-in bytes.
