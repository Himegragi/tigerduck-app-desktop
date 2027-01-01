# Issue tracker: GitHub

Specs, tickets and pull requests live in [Himegragi/tigerduck-app-desktop](https://github.com/Himegragi/tigerduck-app-desktop). Use `gh` for issue operations. The examples below use the checkout's `origin`. Outside the checkout, pass `-R Himegragi/tigerduck-app-desktop` to `gh issue` commands.

## Operations

- Create with `gh issue create --title "..." --body-file <file>`.
- Read with `gh issue view <number> --json number,title,body,labels,comments`.
- List open issues with `gh issue list --state open --json number,title,body,labels,assignees`. Filter with `--label` and `--state` as needed.
- Link a sub-issue with `gh api --method POST repos/Himegragi/tigerduck-app-desktop/issues/<parent>/sub_issues -F sub_issue_id=<child-database-id>`. If unavailable, put `Part of #<parent>` at the top of the child body.
- Comment with `gh issue comment <number> --body-file <file>`.
- Change labels with `gh issue edit <number> --add-label <label>` or `--remove-label <label>`.
- After recording the resolution, close with `gh issue close <number>`.

Write multiline bodies to a temporary UTF-8 file and pass `--body-file`.

## Referencing issues from code

Use `#<number>` in commits and pull requests in this repository. From another repository, use `Himegragi/tigerduck-app-desktop#<number>`.

## Blocking

Use GitHub's native issue dependencies with `gh api --method POST repos/Himegragi/tigerduck-app-desktop/issues/<child>/dependencies/blocked_by -F issue_id=<blocker-database-id>`. Obtain the blocker's database ID with `gh api repos/Himegragi/tigerduck-app-desktop/issues/<number> --jq .id`. If dependencies are unavailable, record `Blocked by: #<number>` at the top of the ticket. A ticket is unblocked when every blocker is closed.

## Pull requests as a triage surface

**PRs as a request surface: no.** _(Set to `yes` if this repo treats external PRs as feature requests; `/triage` reads this flag.)_

## Wayfinding operations

- Map: an issue labelled `wayfinder:map`, containing the destination, notes, decisions so far, and unresolved scope.
- Child tickets: link each to its map as a sub-issue (see **Sub-issue**). Labels: `wayfinder:<type>` (`research`, `prototype`, `grilling`, or `task`); create those only when needed.
- Dependencies: as in **Blocking**.
- Frontier: open children with no open blockers (`issue_dependencies_summary.blocked_by`) and no assignee, in map order.
- Claim the ticket with `gh issue edit <number> --add-assignee @me` before working on it.
- Resolve: post the decision as a comment, close the ticket, and append a linked gist to the map's Decisions so far.
