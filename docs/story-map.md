# Story Map (MVP)

Choose **Visual** beside **Source** to explore the project's knots and stitches,
including loaded `INCLUDE` files. The map shows explicit Ink diverts, tunnel
calls and thread starts. Functions are shown as source sections; their function
calls are not narrative connections. Dynamic and unresolved targets have dashed
cards and connections. This is a source overview, not a complete execution or
reachability analysis: implicit stitch continuation and weave rejoins are not
expanded into individual diagram edges.

## Write and connect

- Select a card to open its properties form. The form shows its name, type, path,
  parameters and file. CodeMirror edits only the selected prose block under
  **Text content**. The inspector groups section details and connections above
  a full-height writing surface. Use the paragraph selector when prose is separated by choices
  or other structure. Declarations, choices, diverts, tags and comments stay in
  Source or their appropriate property forms.
- Rename a simple knot or stitch with **Name**. Same-file static references update
  in the same undo operation. Cross-file references and names used in logic or
  metadata require renaming in Source; the form reports this rather than leaving
  known references broken.
- Select a connection label or line to inspect its exact source statement. Choose
  another **Connection destination**, or drag the selected connection's round
  destination control to another card. Existing arguments and tunnel/thread syntax
  are retained. The normal Ink compiler reports any resulting language errors.
- To create a connection, drag from a card's bottom dot to another card's top dot,
  or select **Connect…** and choose a destination. Choose **Choice** and enter its
  text, or choose **Divert**. **Add connection** changes the source; **Cancel** does
  not. A new divert replaces a simple existing exit. Adding a choice to a section
  that already unconditionally diverts elsewhere requires editing that flow in
  source, so the new choice cannot silently become unreachable. Parameterized
  destinations need their arguments authored in source.
- **New knot** appends an ordinary knot to the main file. Edit its content in the
  inspector. **Find**, **Fit** and **Arrange** help navigate the map.
- Source edits update the diagram. Both editing paths use the same document,
  undo/redo history, dirty status, recovery, save and compilation. A connection
  selected before an intervening source edit must be selected again before it
  can be modified. Complex structural deletion remains a Source operation
  in this MVP. A new unconditional divert cannot be appended to an existing
  choice weave; reconnect a specific transition or edit the weave in Source.
- The workspace has three panels: **Files / Outline** navigation on the far left,
  **Source / Visual** authoring in the middle, and playback on the right. Each
  panel owns its toolbar and sizes its header and content together. The right panel independently
  switches **Debug / Preview**, retaining the existing player, template and
  playthrough when authoring modes change. Select **Back to map** to close the
  properties form within the visual pane. The graph has
  no separate runtime or publishing format; use the normal save and export actions.

Ink content is edited as Ink. Markdown formatting depends on the chosen player;
the map does not convert Ink into Markdown or rich text.

## Layout and settings

Dragging cards or choosing **Arrange** saves positions in `storyMap.positions`
in the existing main-story `.settings.json`. Source, template preferences and
other settings are preserved. Positions are keyed by relative filename and Ink
path. Untitled stories keep their arrangement in memory until saved. Renaming a
section in source gives it a new layout key. Editing text preserves positions and
the current canvas view. The map uses the current editor theme.

Use the chevron in either outer panel header to collapse Files/Outline or
Debug/Preview to a labeled rail. The remaining editor uses the available space.
Select the rail’s chevron to restore the panel; its tab, playthrough and chosen
width are retained. Collapsed states and widths are remembered in the existing
application view preferences, independently of story files.

## Development and verification

This is an isolated Svelte 5 / Svelte Flow component, bundled by Vite. It does not
use React, SvelteKit or a development server in the shipped app. Dagre supplies
the initial directed layout and the explicit Arrange action.

From `app/`, `npm run postinstall`, `npm start` and `npm run build-package` build
the component automatically. After editing `.svelte` files, use
`npm run build:map` before launching Electron directly or running `npm run test:e2e`.
Generated JS/CSS is ignored by Git and included in native packages.

`npm test` covers source projection, scoped references, exact connection edits,
line endings, history, stale edits, settings and real Ink compilation/playthrough.
`npm run test:e2e` exercises the real native graph, source editing, destination
reconnection, choice creation, save, playthrough and restored positions. It can
also target an AppImage using the existing `INKY_EXECUTABLE` setting.
