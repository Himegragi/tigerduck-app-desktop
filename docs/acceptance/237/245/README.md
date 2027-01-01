# Greptile score on the latest PR commit

The independent commit status is **Greptile 5/5**. Follow its Details link for the PR number, full head SHA, decision, score and Greptile review ID. Look up the ID in [Greptile's review API](https://www.greptile.com/docs/api-reference/v1/code-reviews/get-a-code-review) with authorized access. The Actions job itself runs on trusted default-branch code. Its SHA is different from the PR commit being scored.

## Setup and recovery

1. Install the verifier and [workflow](../../../../.github/workflows/greptile.yml) on the default branch. Confirm the repository allows the [trusted PR event](https://docs.github.com/en/actions/reference/security/securely-using-pull_request_target). Public repositories may block it by default. Keep checkout protections enabled. Never run PR code with these credentials.
2. Enable the repository in Greptile. Set the Actions variable `GREPTILE_REPOSITORY_ID` to its Greptile repository ID and the Actions secret `GREPTILE_API_KEY` to a read-only viewer credential. Restrict access to trusted workflows. Recheck the mapping after transfer. The job needs GitHub contents and PR read access and commit status write access.
3. Enable reviews on ready PRs and pushes. Check the [review settings](https://www.greptile.com/docs/code-review/controlling-nitpickiness) for ignored paths, especially Markdown. Use the same gate for code, mixed and documentation-only PRs. If automatic review is unavailable, request a review with `@greptileai` on the PR. Confirm Greptile actually reviews the changed files. A skipped review, including `NO_REVIEWABLE_FILES`, blocks the gate.
4. Open or update a ready PR, or mark a draft ready. The verifier checks up to 21 times at 30-second intervals for a missing or in-progress review. Greptile bot comment activity can refresh the gate. For a late response or a fresh review on the same SHA, run **Verify Greptile score** from the default branch with the PR number. This reads current evidence and does not order a new review. If the service returns no score, check repository access, API availability, review settings and quota. Preserve the failed run and diagnose it before retrying.

The verifier reads the [authenticated review list](https://www.greptile.com/docs/api-reference/v1/code-reviews/list-code-reviews) for the repository URL and PR number, including unfinished attempts. Only a completed merge-request review for the pinned repository, PR and exact live SHA can pass. The newest request by creation time wins. Ties fail closed. PR text, comments, completion checks and old scores cannot grant success. A final PR read guards against a push during lookup. Other required checks remain independent.

## Verification record

At inspection, [draft PR #1](https://github.com/Himegragi/tigerduck-app-desktop/pull/1) had head `8f6912e008c63c9ba0b7cfde1e4c61fc65fda9e1`. Five checks passed. No Greptile check or score was visible in the checks or conversation. This supplies no passing score evidence.

Run `npm run test:verifier` for synthetic API and commit status tests. They do not establish hosted behavior. Before enabling protection in #246, record the following on actual PRs and repeat after transfer.

- Capture a ready code PR and a documentation-only PR, with PR URL, head SHA, review ID, creation time, score, status URL, run attempt and merge eligibility. Verify the status source and the exact SHA in GitHub.
- Observe absent, unfinished, skipped, missing-score and 4/5 reviews blocking. Request a new review and observe a current 5/5 recover. Confirm another required check can still block the same commit.
- Push a second commit. Record the new pending or failing status, late arrival of the old 5/5, and recovery only after the second commit earns 5/5. Repeat draft to ready and same-commit re-review.
- Check automatic refresh, manual refresh, permissions and service outages. [GitHub commit statuses](https://docs.github.com/en/rest/commits/statuses) are shared by PRs with the same head SHA. Verify that the gate blocks shared heads, then close the duplicate or give it a different commit and refresh the remaining PR.
