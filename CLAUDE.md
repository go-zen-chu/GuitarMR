# GuitarMR

Read [docs/development](docs/development/README.md) before changing anything; the rules below come from its "Branches and releases" section.

- Open every PR against `preview-release` (branch off `origin/preview-release`) and turn on auto-merge with a merge commit: `gh pr merge --auto --merge`.
- Never push to `main` or `preview-release`, never open a PR against `main`, and never merge, approve or enable auto-merge on the "Release: preview-release → main" PR: only the owner merges it. When your PR has landed on `preview-release` and the workflow has listed it in that release PR, update the summary between its `<!-- summary:start -->` / `<!-- summary:end -->` markers so it covers the whole release (in English, 3–6 bullets: what it brings for the user, notable risks, what to check on a device), e.g. with `gh pr edit <n> --body-file`; leave the generated list below the markers as it is.
- PR bodies: `## Why` (one or two sentences, quoted in the release PR) and, when a phone or headset check is needed, `## Device check` with `- [ ]` items.

## Running shell commands

Keep commands simple so they match the pre-approved ones and need no permission prompt:

- One command per Bash call: no long `&&` chains such as add, commit, push and `gh pr create` in one go.
- No `cd` before git: run it from the worktree root, or use `git -C <path>`.
- No shell variables, `$(…)` substitutions or heredocs in commands.
- Write commit messages and PR bodies to a file first, then pass the file: `git commit -F <file>`, `gh pr create --body-file <file>`.
- Never force-push or delete branches.

Plain `git add`, `git commit`, `git push`, `gh pr create` and `gh pr merge --auto` are pre-approved.

## Language

This repository is public: write everything that goes into it or onto GitHub in English, including PR titles and bodies, the release summary, commit messages, review and PR comments, release notes, docs (README, docs/, design records, this file) and code comments. App UI strings that are localized on purpose (the Japanese UI of tky) stay as they are; when docs or comments quote one, add an English gloss, e.g. "読み取る" ("Read").
