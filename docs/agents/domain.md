# Domain Docs

This repository uses one domain context: a root `GLOSSARY.md` and decisions under `docs/adr/`.

## Before exploring

Read `GLOSSARY.md` and any ADRs relevant to the area being explored or changed. If they do not exist, proceed silently; don't flag their absence or suggest creating them upfront. `domain-modeling` (reached via `grill-with-docs` and `improve-codebase-architecture`) creates them when terminology or decisions are resolved.

## Vocabulary

Use glossary terms in issue titles, specs, tests, and design discussions. Don't drift to synonyms the glossary explicitly avoids. When a required concept is missing, identify the gap for `domain-modeling` instead of silently inventing competing terminology.

## Decisions

Store ADRs as `docs/adr/<NNNN>-<decision-name>.md`. If a proposal contradicts an existing ADR, identify the conflict and explain why it should be revisited before replacing the decision:

> _Contradicts ADR-0007 (event-sourced orders), but worth reopening because…_
