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
- `webExporter.js` owns web-game generation and story-script updates in the host.
  Requests name a completed compiler session; `Inklecate` resolves its artifact
  only for the compiling window and revokes access on release or window teardown.
  Keep template-copy and destination checks in the existing `WebTemplates` module.

This is an incremental boundary, not complete renderer isolation. Legacy renderer
modules still use Node and Electron. Move a capability behind a narrow host API
when changing its ownership; do not introduce a generic filesystem IPC API.

## CSS

New controls use component-owned styles: `toolbar.css`, `problems-panel.css` and
`web-template-chooser.css`. Prefix selectors with the component root or class;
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

This first increment does not complete the modernization roadmap. Full renderer
isolation, crash recovery and richer semantic navigation remain separate changes.
The inherited scanner's Unicode identifiers are incomplete; the pending regression
test records that gap. Compare native compiler and inkjs behavior before changing
those grammar rules. Native IME and assistive-technology checks still require manual
verification. Narrow-window tests cover the new controls, not a redesign of the
existing two-column editor/player layout.
