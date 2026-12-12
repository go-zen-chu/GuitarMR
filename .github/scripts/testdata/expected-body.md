<!-- summary:start -->
Scan skips chord tables; signing keys are backed up.
<!-- summary:end -->

## Included PRs (3)

### Features

- [#25 Scan and reading: leave a page that is not a score out on its own](https://github.com/go-zen-chu/GuitarMR/pull/25)
  A page of chord diagrams passed detection: its strings run across like a TAB's lines and every fret became a bar line. Its narrow "measures" joined the score.

### Fixes

- [#26 tky: fix the play view crash after undo](https://github.com/go-zen-chu/GuitarMR/pull/26)

### Internal

- [#24 android: back up and restore signing keys with LastPass](https://github.com/go-zen-chu/GuitarMR/pull/24)
  Adds a script that stores the signing keystores in LastPass and restores them.

## Check on a device

- [ ] Open a PDF with a chord table page; the page is left out (#25)

---
Updated by the release-train workflow on each push to `preview-release` (at 0123456). Only the owner merges this PR, with a merge commit.
