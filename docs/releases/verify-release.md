# Verify a stable desktop release

Run this check in the release job before packaging and again before creating or updating a draft. Ordinary PRs can keep the current product version.

1. Commit the desktop version in `package.json` and the matching update notes in `docs/releases/v<version>.md`. Keep the lockfile in sync. The first stable release is `v1.0.0`. Later versions must exceed every published stable desktop release.
2. Use a clean checkout of the reviewed commit with all tags fetched. Supply the full reviewed SHA and proposed tag from the release request. An existing tag must target that commit. A new tag can be proposed before it exists.
3. Fetch fresh release history from this desktop repository. Stop on fetch failure. In a Bash job with `GH_TOKEN`, `GITHUB_REPOSITORY`, `REVIEWED_SHA` and `RELEASE_TAG` set, run

   ```bash
   set -eu
   history="$RUNNER_TEMP/releases.json"
   gh api --paginate --slurp "repos/$GITHUB_REPOSITORY/releases?per_page=100" > "$history"
   npm run --silent verify:release -- "$REVIEWED_SHA" "$RELEASE_TAG" "$history"
   ```

The input is an array of GitHub API pages. Each release has `tag_name`, `draft` and `prerelease` fields. Drafts and prereleases are excluded from the stable comparison. An empty repository returns one empty page (`[[]]`). The verifier works offline and relies on the caller for complete, current history and tags.

On success stdout contains a single JSON object with `sha`, `version`, `tag` and the committed Markdown `notes`. Use the same SHA for all packages and the draft target. Include the notes with the installation instructions and source link. Check the first release's manual reinstall reminder and Windows testing and signing disclosures against the final acceptance record before review.

On failure stop the release job, correct the reported input and rerun. Changes to the candidate require a new reviewed SHA. The command creates no tags or releases.
