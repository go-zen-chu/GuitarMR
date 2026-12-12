# GuitarMR

Read [docs/development](docs/development/README.md) before changing anything; the rules below come from its "Branches and releases" section.

- Open every PR against `preview-release` (branch off `origin/preview-release`) and turn on auto-merge with a merge commit: `gh pr merge --auto --merge`.
- Never push to `main` or `preview-release`, never open a PR against `main`, and never merge, approve or enable auto-merge on the "Release: preview-release → main" PR: only the owner merges it. You may write the release summary between its `<!-- summary:start -->` / `<!-- summary:end -->` markers when asked.
- PR bodies: `## Why` (one or two sentences, quoted in the release PR) and, when a phone or headset check is needed, `## Device check` with `- [ ]` items.
