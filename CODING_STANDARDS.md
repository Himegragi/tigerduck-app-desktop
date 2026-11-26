# Coding standards for reviewers

- **UI copy.** Check that UI text reuses a key the Apple app ships in `app-translation`. Where iOS shows no text, follow its behavior and keep that spot text-free. For a new desktop-only key, require an explanation of the harm users would face without the text.
- **Mac parity.** Compare desktop behavior and layout with the Mac app in the `tigerduck-app/tigerduck-app` repository under `swift/TigerDuck/Platform/Mac/`. Flag divergences unless an ADR or the spec allows them.
