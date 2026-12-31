# CI routing acceptance for #240

| Event | Expected jobs |
| --- | --- |
| Push to a development or integration branch | PR checks only if there is a corresponding PR event |
| Draft opened, reopened, updated or converted back to draft | Draft quality checks, including a production build |
| Reviewable PR opened, reopened, updated or marked ready | Full quality checks and Windows and Linux full verification |
| Documentation-only PR in either state | Routing and an explicit successful result |
| Manual CI dispatch | Full quality checks, Windows and Linux full verification and both platforms' installers |
| Push to `main` | Basic build and translation validation |

The route job exposes `needs.route.outputs.mode` as `draft`, `full`, `docs` or `main`. Consumers of `full` that apply only to PRs also check `github.event_name`. PR routing uses the event base and head SHAs and the complete merge-base diff. Markdown under `docs/` and the named root Markdown files in the router are eligible for the documentation shortcut. Changes outside that set run the appropriate checks, including moves from code to documentation. An empty diff runs the applicable checks.

`CI result` summarizes the selected work for reviewable PRs. Drafts report `Draft CI result`. The check for applicable installer targets and its merge policy are covered by #244 and #245. The installer workflows have no PR triggers of their own. For a reviewable PR, CI calls the Windows and Linux ones that the changed files affect, and drafts build no installers. A cancelled run ends in a failing result, because GitHub counts a skipped required check as passed.

For full runs the result requires both the [full quality profile](../../../agents/pr-quality.md) and the [desktop verification verdict](../../../agents/local-verification.md#full-verification-in-ci). Both use the PR head SHA or the selected manual dispatch commit. A skipped or failed required job blocks success.

## Hosted acceptance

The current default branch has no workflow files. Merge the approved workflow files into the default branch to activate manual dispatch. Then dispatch CI on the default branch and verify both platform jobs. Record the first post-merge build separately. Confirm the actual check names and results before setting required checks. [GitHub manual dispatch documentation](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#workflow_dispatch)

1. Open two PRs with program changes. Use a draft for one and open the other ready for review. Record the event action, head SHA, run URL and jobs for each.
2. Push consecutive commits while verification is running. Confirm a development or integration push creates only the PR-triggered run and cancels the older run for that PR. Check the other PR and any manual or release run independently.
3. Mark the draft ready, convert it back to draft, then mark it ready again without changing the head SHA. Record each result and confirm full verification runs each time the PR becomes ready.
4. Open a reviewable documentation-only PR. Confirm `CI result` succeeds with the explicit documentation result. Add a program change and confirm the latest run selects both platforms.
5. Record the default-branch dispatch, post-merge build, and observed merge eligibility for success, failure, a cancelled run and an in-progress replacement run.

Hosted run URLs and merge eligibility are pending. Local CLI and handoff evidence verify routing inputs and the checked-out build. GitHub runs are needed to verify event delivery, cancellation and branch protection behavior.
