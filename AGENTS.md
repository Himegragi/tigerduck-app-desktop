# TigerDuck Desktop App

Reviewers use [CODING_STANDARDS.md](CODING_STANDARDS.md) to assess UI copy and Mac parity.

For focused ticket handoffs use `npm run test:handoff` as described in [Local PR verification](docs/agents/local-verification.md).

Before running the local PR matrix or declaring a PR ready, follow [Local PR verification](docs/agents/local-verification.md).

## Agent skills

### Issue tracker

Use GitHub Issues in `Himegragi/tigerduck-desktopapp-issues` (a separate private repo, not this code repo) for specs and tickets. Before creating, reading, or updating issues, read `docs/agents/issue-tracker.md`.

### Triage labels

Default five-role vocabulary (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one root `GLOSSARY.md` and `docs/adr/`. See `docs/agents/domain.md`.
