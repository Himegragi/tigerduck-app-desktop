# Issue tracker: GitHub

Specs and tickets live in GitHub Issues at https://github.com/Himegragi/tigerduck-desktopapp.
Use `gh` for issue operations. On this Windows machine, run every `git` and `gh` command through `wsl.exe -e`; use relative paths for file arguments.

## Operations

Run these commands from this repository inside WSL, or prefix each with `wsl.exe -e` from Windows:

- Create: `gh issue create --title "..." --body-file <file>`.
- Read: `gh issue view <number> --json number,title,body,labels,comments`.
- List: `gh issue list --state open --json number,title,body,labels,assignees`; filter with `--label` and `--state` as needed.
- Sub-issue: `gh api --method POST repos/Himegragi/tigerduck-desktopapp/issues/<parent>/sub_issues -F sub_issue_id=<child-database-id>`. If unavailable, put `Part of #<parent>` at the top of the child body.
- Comment: `gh issue comment <number> --body-file <file>`.
- Label: `gh issue edit <number> --add-label <label>` or `--remove-label <label>`.
- Close: `gh issue close <number>` after recording the resolution.

Write multiline bodies to a temporary UTF-8 file and pass `--body-file`. Infer the repository from the `origin` remote, or specify `--repo Himegragi/tigerduck-desktopapp` when outside this checkout.

When a skill says to publish a spec or fetch a ticket, create or read a GitHub issue here.

## Blocking

Use GitHub's native issue dependencies: `gh api --method POST repos/Himegragi/tigerduck-desktopapp/issues/<child>/dependencies/blocked_by -F issue_id=<blocker-database-id>`. Obtain database IDs with `gh api repos/Himegragi/tigerduck-desktopapp/issues/<number> --jq .id`; use database IDs, not issue numbers or node IDs. If dependencies are unavailable, record `Blocked by: #<number>` at the top of the ticket. A ticket is unblocked when every blocker is closed.

## Pull requests as a triage surface

**PRs as a request surface: no.** _(Set to `yes` if this repo treats external PRs as feature requests; `/triage` reads this flag.)_

Issues and pull requests share a number space; resolve which resource a supplied number identifies before acting (`gh pr view <n>`, falling back to `gh issue view <n>`).

## Wayfinding operations

- Map: an issue labelled `wayfinder:map`, containing the destination, notes, decisions so far, and unresolved scope.
- Child tickets: link each to its map as a sub-issue (see **Sub-issue**). Labels: `wayfinder:<type>` (`research`, `prototype`, `grilling`, or `task`); create those only when needed.
- Dependencies: as in **Blocking**.
- Frontier: open children with no open blockers (`issue_dependencies_summary.blocked_by`) and no assignee, in map order.
- Claim: `gh issue edit <number> --add-assignee @me` before working the ticket.
- Resolve: post the decision as a comment, close the ticket, and append a linked gist to the map's Decisions so far.
