# android

**tky**: the phone page of `web/` (`@guitarmr/demo`) as an Android app (ADR-010):
a WebView running the page from the app's assets, plus what a browser tab
lacks there:

| Page needs | The app gives it |
| --- | --- |
| claude.ai `sample` (reading with Claude) | The Claude API, called by the page with the user's own API key; the app asks for the key on the first reading and keeps it on the device |
| claude.ai `downloads` (saving `.gts.json`, the library export) | Android's save picker |
| `<input type="file">`, `capture` | The document picker; the camera app (photos land in `Pictures/tky`) |
| pdf.js from the CDN | pdf.js bundled in the app, so analysis works offline |

Kotlin with no libraries (platform `WebView` and `Activity` only). The
JavaScript side of the bridge is `web/packages/demo/src/android-host.ts`.

| App | Package | Built by |
| --- | --- | --- |
| tky | `xyz.amasuda.tky` | `main` (each release) → GitHub Release `vX.Y.N` |
| tky preview | `xyz.amasuda.tky.preview` | `preview-release` (each merged PR) → prerelease `tky preview X.Y.N`, tag `vX.Y.N-preview` |

Both install side by side with their own data. To change or remove the API
key later, open the settings (the gear) → **API キーを変える・消す** ("Change or delete the API key"), or
long-press the app icon → **API キー** ("API key"); the dialog shows the start and
the last four characters of the stored key and the day it was saved
(with the days since), so it can be found in the Claude Console. The back button goes back in the
page (closes the editor or the play view, then returns to the score list);
on the score list it sends the app to the background.

## Install with Obtainium

[Obtainium](https://github.com/ImranR98/Obtainium) installs and updates the
app straight from this repository's GitHub releases.

- **Release app**: add `https://github.com/go-zen-chu/GuitarMR` with the
  default settings. Prereleases are ignored, so only `main` builds arrive.
- **Preview app (the release train)**: add the same URL once more with
  - *Include prereleases*: on
  - *Filter release titles by regular expression*: `^tky preview`

  Each PR merged into `preview-release` publishes a new prerelease; the
  newest 3 are kept (see docs/development, "Branches and releases"). PRs
  publish nothing: their APK is kept as a workflow artifact.

The two apps have their own signing keys: the release key is only available
to `main` builds, so a preview build can never sign as the release app. Each app
keeps one key, so updates install in place. The APK of a run is also kept as
a workflow artifact.

## Build locally

Requires JDK 17 and the Android SDK (platform 36), plus the web workspace
setup (`web/README.md`).

```sh
(cd web && pnpm install && pnpm --filter @guitarmr/demo build:android)  # web/packages/demo/dist/android
cd android
./gradlew testReleaseUnitTest lintRelease assembleRelease assembleDebug  # CI builds one of the two
adb install -r app/build/outputs/apk/debug/app-debug.apk                 # the preview app
```

Without the signing variables both builds use the local debug key. The
page in a debug build can be inspected from `chrome://inspect`.

## Accessibility checks

Both run in CI's `build` job, which PRs to `preview-release` and `main` must pass:

- Lint fails on every check of its Accessibility category (`lint` in
  `app/build.gradle.kts`).
- `AccessibilityChecksTest` runs Google's Accessibility Test Framework
  (the latest preset: 48dp touch targets, text contrast, missing and
  duplicate labels, …) over the app's own screens, the page's WebView and
  both forms of the API key dialog, under Robolectric on the JVM (no
  emulator). The page inside the WebView is checked by axe-core in the web
  e2e tests (`web/packages/e2e/test/a11y.test.ts`).

## Signing

CI signs each app with its own keystore; a `main` build fails without the
release key. The release APK is built in a job of its own (no Gradle cache,
only after the tests pass) in the `release` environment. Before publishing,
`scripts/verify-apk-cert.sh` checks every APK against its key's certificate
SHA-256, written in `.github/workflows/android.yml` (`TKY_*_CERT_SHA256`) so
that a change of key goes through review.

| App | Where the secrets live | Secrets |
| --- | --- | --- |
| tky | Environment `release` (deployable from `main` only) | `TKY_KEYSTORE_BASE64` (the keystore, base64), `TKY_KEYSTORE_PASSWORD`, `TKY_KEY_PASSWORD` |
| tky preview | Repository secrets | `TKY_PREVIEW_KEYSTORE_BASE64`, `TKY_PREVIEW_KEYSTORE_PASSWORD` |

The key alias is `tky` (in `app/build.gradle.kts`): not a secret, and as
one it would mask every "tky" in the CI logs.

`android/scripts/setup-signing.sh release` and `... preview` create each
key once (`~/.config/tky/tky-<app>.jks` by default) and register its
secrets with `gh`; `release` also creates the environment and removes the
release key from the repository secrets. Back up each keystore and its
password file offline: Android only accepts updates signed with the same key.
`android/scripts/lastpass-signing.sh` keeps each pair in a LastPass secure
note (`Signing/<name>`) and restores it:

```sh
lpass login <email>
android/scripts/lastpass-signing.sh backup tky-release ~/.config/tky/tky-release.jks
android/scripts/lastpass-signing.sh backup tky-preview ~/.config/tky/tky-preview.jks
android/scripts/lastpass-signing.sh restore tky-release ~/.config/tky/tky-release.jks
```
`android/scripts/test/test-lastpass-signing.sh` tests the script against a stub
`lpass` (CI runs it too); keep the stub in line with the real CLI's options.
A new key also needs its certificate SHA-256 updated in the workflow.

A preview app installed before the preview key was split off carries the
release key: uninstall it once to take the first preview-signed build.

## Layout

```
app/src/main/java/xyz/amasuda/tky/
├── MainActivity.kt   Composition root: WebView, pickers, the key dialog, saving
├── HostBridge.kt     The page's `GuitarMRAndroid` interface (checks what the page passes)
├── PageAssets.kt     Which URLs are the page's own, and the bundled file for each
├── ApiKeyStore.kt    The API key on the device, and the check of a typed key
├── FileChooser.kt    `<input accept/capture>` to picker MIME types
└── Js.kt             Values handed back into the page as script literals
```
