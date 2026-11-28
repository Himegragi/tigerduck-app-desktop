# Coding standards for reviewers

- **UI copy.** Check that UI text reuses a key the Apple app ships in `app-translation`. Where iOS shows no text, follow its behavior and keep that spot text-free. For a new desktop-only key, require an explanation of the harm users would face without the text.
- **Mac parity.** Compare desktop behavior and layout with the Mac app in the `tigerduck-app/tigerduck-app` repository under `swift/TigerDuck/Platform/Mac/`. A divergence that no ADR or spec allows is above nit, even when a code comment explains it; list it as an owner decision.
- **Tests.** For each behavior fix, revert or mutate the fix and confirm the matching test fails. Require an explanation of why a scenario no longer matters when a change removes or weakens its test coverage.
- **Failure defaults.** When a failed read substitutes a default such as `[]`, `{}`, or `undefined`, check that writes preserve stored data and the app recovers on its own once reads succeed. Where iOS shows failure text, check that the UI distinguishes the failure from a confirmed empty state. Where iOS stays quiet, the app may stay quiet too.
