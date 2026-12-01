# Maintaining the fork

Keep changes incremental: characterize the current author workflow, add a failing
test for the intended change, then change the smallest responsible component.
Use the existing plain JavaScript modules; a framework migration is not required.

## Ownership

- `InkDocument` owns a file's CodeMirror state. Change it through transactions or
  commands, not by replacing its state. `EditorView` displays the active document;
  switching files must preserve selection, history and folds.
- `inkTokenizer.js` owns the pure Ink scanner. `inkLanguage.js` adapts its output
  to CodeMirror. Keep lexical rules in one place and compare incremental scanning
  with a fresh scan when changing grammar behavior.
- `inkIdentifiers.js` defines Ink's compiler-specific character ranges. Tests
  compare them with inkjs and representative native compilations; do not substitute
  JavaScript's identifier rules. The editor uses current Ink's shared grammar;
  tests explicitly record the bundled compilers' differing kana support.
- `InkFile` owns its document and symbols; `InkProject` owns files and its watcher.
  Subscriptions return disposers. Closing, replacing or removing a model must
  cancel its subscriptions and pending work without destroying the shared view.
- `LiveCompiler` owns compiler issue ordering. `problemsPanel.js` owns a separate
  display copy, filters and focus. Views must not mutate compiler data.
- `ToolbarView` renders controls and host summaries. `webControls.js` connects its
  named actions to the host. Native menus and toolbar buttons share `webActions.js`
  so they act on the same project operations. Renderer requests must originate
  from the registered project window's main frame.
- `ProjectWindow` owns native dialogs, project web settings and the browser-preview
  lifecycle. Persistent template/export choices remain in the existing story
  settings file; do not introduce a second settings store.
- `projectWebSettings.js` supplies project export preferences and their existing
  persistence/error handling. `renderer/projectExport.js` coordinates export
  dialogs, narration preparation and compilation. The host exporter reuses the
  narration service before copying and builds folder/ZIP output through the same
  file plan; `exportZip.js` streams a staged export and replaces the ZIP last.
- `main-process/updates.js` owns release checks, channel filtering and update
  consent. App preferences stay in the existing view settings. Installation must
  wait for every document's normal close/save guard; a canceled or failed save
  cancels the restart. Release packaging and platform limits are in [the update guide](docs/updates.md).
- `PreviewPane` owns Debug/Web visibility and its sandboxed loopback iframe. Both
  runtimes remain mounted and independent. Its measured width is shared with the
  top toolbar; preview messages use the bottom status bar. `ProjectWindow` owns the shared preview
  server; views consume its status and URL, rather than opening browsers themselves.
- `sourcePersistence.js` owns per-file source replacement and conflict checks.
  `InkProject` serializes saves and reconciles disk changes. `sourceRecovery.js`
  in the host owns private recovery records; its renderer connector snapshots and
  restores plaintext buffers. Recovery never automatically writes source files.
- `AuthorStatus` renders file/conflict/recovery state and named decisions, without
  filesystem access. `split.js` owns resize interaction and preferred ratios;
  `ProjectWindow` persists them in the existing user view settings.
- `webExporter.js` owns configured web-game/content generation in the host.
  Requests name a completed compiler session; `Inklecate` resolves its artifact
  only for the compiling window and revokes access on release or window teardown.
  Keep template-copy and destination checks in the existing `WebTemplates` module.
- `storyImages.js` defines literal image-tag paths; its host module imports chosen
  files and copies referenced artwork during export. Image choices remain in Ink
  source, not project settings; templates own their visual presentation.
- `inkNarration.js` projects prose with source ranges and resolves narration
  defaults for the visual editor. Tags and stable IDs remain in Ink. Its temporary
  text draft preserves typing whitespace and paragraph identity while metadata
  stays hidden; source edits still go through the owning `InkDocument`.
  `inkSourceTags.js` shares leading-tag ranges between image and narration forms.
- `narrationMetadata.js` owns shared runtime voice resolution; the directory
  template ships the same browser-compatible module. `narration.js` extracts
  actual emitted lines. `main-process/narration.js` owns authorized compiler
  artifacts, batch approval/cancellation, staged audio and binding publication.
  `narrationProvider.js` owns installation-local credentials and the WAV speech
  protocol; UI receives only
  connection metadata. Projects own recording policy in the existing atomic
  settings file. Dynamic tags remain source metadata, not baked audio.

This is an incremental boundary, not complete renderer isolation. Legacy renderer
modules still use Node and Electron. Move a capability behind a narrow host API
when changing its ownership; do not introduce a generic filesystem IPC API.


## CSS

New controls use component-owned styles: `toolbar.css`, `problems-panel.css` and
`web-template-chooser.css`, `preview-pane.css`, `author-status.css` and `splitter.css`.
Prefix selectors with the component root or class;
avoid collisions with Photon and unrelated controls. Editor styles belong in
`inkTheme.css`. Shared control colors, spacing and geometry live in `ui-tokens.css`;
themes override tokens instead of copying component rules. Keep remaining legacy
styles in place until their owning component changes.

## Verification

See the [development instructions](README.md#help-develop-inky) for installation and test
commands. `npm test` covers models, host contracts and DOM behavior. `npm run
test:e2e` runs the real app, native compiler and exported browser player; it also
checks toolbar and Problems geometry across four themes. Run it against a native
package when changing runtime, packaging or host boundaries. The harness uses
temporary projects and profiles with Chromium sandboxing enabled.

Test observable outcomes: per-file undo/selection, compiler navigation, exported
content and browser state. Avoid assertions that only mirror private implementation.
Unit tests do not establish native keyboard, accessibility or platform behavior.
The CI matrix runs development and packaged workflows on Linux, macOS and Windows.

## Remaining work

Full renderer isolation and richer semantic navigation remain separate changes.
Compare native compiler and inkjs behavior before changing grammar rules.
Recovery retains the last completed snapshot, and a multi-file save is not an
all-or-nothing filesystem transaction. Native IME and assistive-technology checks still require manual
verification. Narrow-window tests cover the new controls, not a redesign of the
existing two-column editor/player layout.

ESLint and FTA checks run in CI and release builds. Follow [Code-quality gates](docs/code-quality.md)
when changing code or lowering legacy-debt allowances.
