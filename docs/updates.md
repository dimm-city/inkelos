# Application updates

Use **Help → Updates → Release Channel** to choose:

- **Stable** (default): finished releases.
- **Beta**: beta and stable releases.
- **Alpha**: alpha, beta, and stable releases.

Inkelos checks shortly after launch and every four hours. Turn off **Check
Automatically** to check only on demand. These preferences are saved in
`view-settings.json` inside Inkelos's application data directory, alongside theme
and editor preferences. They apply to the app, not to individual stories.

When a newer release is available, choose **Download Update** or **Later**. Once
downloaded, choose **Restart and Update** or continue writing; the same action
remains under Help → Updates. Updates are never installed simply because you quit.
Restart uses the normal save/discard/cancel prompts for every open story. Canceling
or failing a save cancels the update restart, leaving the download ready to retry.

Changing channels discards the previous channel's pending update. Inkelos never
downgrades: when leaving a prerelease channel, you keep that version until a newer
release is available on your selected channel. Background network errors stay
quiet; a manual check reports failures and can be retried from the menu.

## Platform support

Automatic download, verification and restart installation use `electron-updater`:

- **Linux**: run the release `.AppImage` from a writable location.
- **Windows**: install using the release NSIS `.exe` installer (per-user, without
  administrator privileges).
- **macOS**: builds are unsigned, so updates open the matching GitHub release
  page for manual download and replacement. Native automatic installation needs
  signed macOS builds.

Other packaged installations, including old extracted ZIP builds, use the same
manual-download fallback. Development runs do not check for updates. Existing
versions without this feature need one manual upgrade to an updater-enabled build.

## Building and releasing

Install dependencies in `app/`, then build release artifacts locally:

```sh
npm ci
npm run dist -- --linux AppImage --x64
npm run dist -- --win nsis --x64
npm run dist -- --mac zip --universal
```

Run each platform's build on that platform. Outputs go to `ReleaseUpload/`.
These commands never publish. The older `build-package` commands remain available
for unpacked development/testing builds; use `dist` for updatable releases.
`BUILD_FOR_LINUX.sh` installs locked dependencies and delegates to the same
AppImage build, including update metadata.

The **Build and release Inkelos** GitHub workflow accepts a version via manual
dispatch, or runs for a `v` version tag. It stamps that version into the built app,
tests and builds all platforms, then publishes one complete GitHub release.
Stable releases must come from the default branch. Use only `X.Y.Z`,
`X.Y.Z-beta.N`, or `X.Y.Z-alpha.N`; other prerelease names are unsupported by
the GitHub updater's channel selection. Prereleases are marked accordingly and
never replace GitHub's latest stable release.

`electron-builder.yml` declares the GitHub feed and embeds `app-update.yml` in the
app. Publish the generated `latest*.yml` files and blockmaps together with their
corresponding AppImage/installer. Their versions, sizes and SHA-512 hashes must
match the unmodified artifacts. The workflow uploads all of these files; uploading
only a ZIP or an AppImage does not create a working update feed.
