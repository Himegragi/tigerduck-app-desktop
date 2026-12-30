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

## Prepare the draft after transfer

Run **Prepare a desktop release draft** from Actions only after the public transfer to `tigerduck-app/tigerduck-app-desktop`, the URL cutover, required checks, Greptile 5/5 and the release owner's platform and [real-service acceptance](../acceptance/239/263/README.md). Select the reviewed ref, enter its full SHA and proposed stable tag, and keep the ref and tags fixed throughout review. The workflow refuses the personal repository. Follow the [transfer checklist](repository-transfer.zh-TW.md), which lists every address to switch, as part of the transfer.

1. Confirm the [Windows 11 release runners](windows.md#release-runners) are available. Preflight checks the x64 runner label, fetches all tags and paginated release history and runs the check above. Full Windows and Linux verification and **Release package verification** then run on that same SHA independently of PR selection and cancellation. Standalone installer and package workflows remain read-only.
2. After the existing install, launch and local update tests, each builder checks the unpacked `resources/app-update.yml` feed and channel, and refuses an app that still links to the personal repository. Its candidate artifact includes a private build record with the checkout SHA, target, version, run, attempt and SHA-256 digests. The final job downloads this attempt's artifacts only, refreshes tags and history and reruns the release check. It cross-checks the records, filenames, manifests, sizes and SHA-512 package checksums before creating a draft.
3. The only write job creates a draft and uploads the two installers, their blockmaps, the AppImage and three manifests. It inserts the committed notes, Windows and Linux guides and links to the reviewed source and license. The job checks the upload responses and fetches the draft again to verify its state, target, text and eight asset sizes and SHA-256 digests.
4. Keep the draft URL and the `release-evidence-<run>-<attempt>` artifact with the full verification results, package runs and manual acceptance record. Compare the receipt in `draft.json` with the draft and reviewed SHA. Check the first-release disclosures, signed-out source access and the update URL inside each installed candidate. Only the project owner may approve and publish the complete draft as the latest stable release. After publication, check the signed-out downloads and run the [lower-version update checks](lower-version-update.zh-TW.md) for all three targets.

A failed job or missing receipt blocks handoff. An interrupted upload can leave a partial draft. Save the failing run and inspect that draft before taking any action. Reruns never replace assets, change an existing release or publish. Only an existing draft with matching target, text and bytes can pass again. Resolve conflicting drafts manually with the owner. Rebuild all jobs together for a new attempt, since rebuilt bytes can differ. A source change requires a newly reviewed SHA.

## Offline rehearsal

From an initialized checkout with Node.js 24 and dependencies installed, run `node --test scripts/release-draft.test.mjs scripts/verify-release.test.mjs`. These tests use disposable Git repositories, synthetic package files and a local GitHub API stand-in. They cover a complete draft, invalid history and requests, missing or mixed artifacts, bad checksums and manifests, incomplete uploads and read-only retries. They neither contact GitHub nor establish acceptance of the real installers. Repeat candidate acceptance in the transferred repository.
