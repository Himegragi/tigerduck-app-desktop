# Issue tracker: GitHub

Specs and tickets live in GitHub Issues at https://github.com/Himegragi/tigerduck-desktopapp-issues, a private repository separate from this code repository (`Himegragi/tigerduck-desktopapp`).
Use `gh` for issue operations.

Because issues live outside this checkout, `gh` cannot infer the issue repository from the `origin` remote. Always pass `--repo Himegragi/tigerduck-desktopapp-issues` (or `-R`) to `gh issue` commands, and use `repos/Himegragi/tigerduck-desktopapp-issues/...` in `gh api` paths.

## Operations

- Create: `gh issue create -R Himegragi/tigerduck-desktopapp-issues --title "..." --body-file <file>`.
- Read: `gh issue view <number> -R Himegragi/tigerduck-desktopapp-issues --json number,title,body,labels,comments`.
- List: `gh issue list -R Himegragi/tigerduck-desktopapp-issues --state open --json number,title,body,labels,assignees`; filter with `--label` and `--state` as needed.
- Sub-issue: `gh api --method POST repos/Himegragi/tigerduck-desktopapp-issues/issues/<parent>/sub_issues -F sub_issue_id=<child-database-id>`. If unavailable, put `Part of #<parent>` at the top of the child body.
- Comment: `gh issue comment <number> -R Himegragi/tigerduck-desktopapp-issues --body-file <file>`.
- Label: `gh issue edit <number> -R Himegragi/tigerduck-desktopapp-issues --add-label <label>` or `--remove-label <label>`.
- Close: `gh issue close <number> -R Himegragi/tigerduck-desktopapp-issues` after recording the resolution.

Write multiline bodies to a temporary UTF-8 file and pass `--body-file`.

When a skill says to publish a spec or fetch a ticket, create or read a GitHub issue in `Himegragi/tigerduck-desktopapp-issues`.

## Referencing issues from code

Commits and pull requests live in `Himegragi/tigerduck-desktopapp`, so a bare `#<number>` there points at the wrong repository. Reference tickets with the full form `Himegragi/tigerduck-desktopapp-issues#<number>`, for example `Closes Himegragi/tigerduck-desktopapp-issues#12` in a PR body.

## Blocking

Use GitHub's native issue dependencies: `gh api --method POST repos/Himegragi/tigerduck-desktopapp-issues/issues/<child>/dependencies/blocked_by -F issue_id=<blocker-database-id>`. Obtain database IDs with `gh api repos/Himegragi/tigerduck-desktopapp-issues/issues/<number> --jq .id`; use database IDs, not issue numbers or node IDs. If dependencies are unavailable, record `Blocked by: #<number>` at the top of the ticket. A ticket is unblocked when every blocker is closed.

## Pull requests as a triage surface

**PRs as a request surface: no.** _(Set to `yes` if this repo treats external PRs as feature requests; `/triage` reads this flag.)_

Pull requests live in the code repository `Himegragi/tigerduck-desktopapp`; issues live in `Himegragi/tigerduck-desktopapp-issues`. The two repositories have separate number spaces, so a number alone is ambiguous: use `gh pr view <n> -R Himegragi/tigerduck-desktopapp` for a PR and `gh issue view <n> -R Himegragi/tigerduck-desktopapp-issues` for an issue.

## Wayfinding operations

- Map: an issue labelled `wayfinder:map`, containing the destination, notes, decisions so far, and unresolved scope.
- Child tickets: link each to its map as a sub-issue (see **Sub-issue**). Labels: `wayfinder:<type>` (`research`, `prototype`, `grilling`, or `task`); create those only when needed.
- Dependencies: as in **Blocking**.
- Frontier: open children with no open blockers (`issue_dependencies_summary.blocked_by`) and no assignee, in map order.
- Claim: `gh issue edit <number> -R Himegragi/tigerduck-desktopapp-issues --add-assignee @me` before working the ticket.
- Resolve: post the decision as a comment, close the ticket, and append a linked gist to the map's Decisions so far.
