# Legacy course hide

Both JSON files are unmodified output from commit `2e0d0145d936b609c89b6e0289e621ab2869fac6`. This predecessor of `79088a25` wrote a hide without an acknowledgement field in both histories. The replay uses the historical `ManualCourses`, `CourseSync`, `TigerSyncClient` pull logic and on-disk `LocalCache` writer with a fixed clock and synthetic server responses.

| Time (UTC) | Uploaded hide | Local-only hide |
| --- | --- | --- |
| 00:00:00 | Read an empty roster at revision 0. | Read a hide tombstone at revision 0. |
| 00:00:01 | Hide the school course with sync enabled. The server accepts the DELETE and the writer clears the pending timestamp. | Hide the same course with sync disabled. |
| 00:00:02 | A course change triggers a full pull at revision 1 containing the hide tombstone. | An assignment change advances the revision to 1 and the writer copies the old roster. |

The replay checks the DELETE and full-pull counts before comparing both complete files byte for byte. The desktop tests load the shared output and supply either a re-added server course or a matching hide tombstone.

To reproduce from a repository with Node 24 and the project's esbuild installed, set `scratch` to an empty task directory and run from the repository root in Bash.

```sh
fixture="$PWD/tests/fixtures/legacy-course-hide"
deps="$PWD/node_modules"
git archive 2e0d0145d936b609c89b6e0289e621ab2869fac6 | tar -x -C "$scratch"
cp "$fixture/replay.mjs" "$scratch/"
cd "$scratch"
NODE_PATH="$deps" "$deps/.bin/esbuild" replay.mjs --bundle --platform=node --format=esm --outfile=replay-bundled.mjs
node replay-bundled.mjs
cmp uploaded/manually-added.json "$fixture/manually-added.json"
cmp uploaded/courses.json "$fixture/courses.json"
```
