# CodeMirror 6 spike

This records the original spike. See [Maintaining the fork](ARCHITECTURE.md) for
the subsequent hardening, ownership rules and remaining modernization work.

This branch replaces the source editor and expression-watch editors with CodeMirror 6. It uses CommonJS packages in the existing Electron renderer; there is no new bundler or application framework.

The existing Ink grammar supplies both the stream highlighter and symbol extraction. Files own their CodeMirror states so undo, selections and folds remain separate. The shared view attaches to the selected file. Existing compiler, project settings, templates and browser preview interfaces are retained.

Ported behavior includes Ink completion, custom instruction prefixes, knot/stitch folding, compiler diagnostics and tooltips, Alt-click includes/diverts, navigation, comments, multiple cursors, search/replace, zoom, all four themes, expression watches, and source reloads. File saves retain their line endings. A missing scope check and dropped recursive argument in existing divert navigation were fixed during the port.

## Run and build

From `app`, run `npm ci` and `npm start`. Run `npm test` for regression tests. Git LFS compiler assets must be materialized. `npm run build-package -- linux` builds the usual Linux package without replacing an installed application.

## Validation and limits

Automated tests cover language contexts, symbols, folding, completion, per-file history, reloads, line endings and the existing template/preview features. The tokenizer was compared with the previous Ace implementation across all 3,454 lines of the bundled Ink guide, with matching token types and text after combining adjacent identical types.

Real Electron and Chrome checks cover editing, file switching, native compilation with includes, diagnostics, watches, theme rendering, template import/export, browser play and live updates preserving game state. Local evidence is in `.scratch`.

CodeMirror supplies its own completion and search interfaces and standard editor bindings; this is not an exhaustive recreation of Ace shortcuts. The common shortcuts listed in Inky are retained. Ace's indentation-guide overlay is removed. Native macOS/Windows behavior, IME input and very large projects still need hands-on testing before considering a production migration.
