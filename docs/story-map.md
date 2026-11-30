# Story Map (MVP)

Choose **Visual** beside **Source** to explore the project's knots and stitches,
including loaded `INCLUDE` files. The map shows explicit Ink diverts, tunnel
calls and thread starts. Functions are collected inside a **Functions** card, collapsed by default. Expand
it to browse function signatures and open their code in Source. Function calls
are not narrative connections. Dynamic and unresolved targets have dashed
cards and connections. This is a source overview, not a complete execution or
reachability analysis: implicit stitch continuation and weave rejoins are not
expanded into individual diagram edges.

## Write and connect

- Click a card to select it. Use its **Edit** action to open its properties form. The form shows its name, type, path,
  parameters and file. CodeMirror edits only the selected prose block under
  **Text content**. The inspector groups section details and connections above
  a full-height writing surface. Use the content-block selector when prose is separated by choices
  or other structure. Declarations, choices, diverts, tags and comments stay in
  Source or their appropriate property forms.
- Rename a simple knot or stitch with **Name**. Same-file static references update
  in the same undo operation. Cross-file references and names used in logic or
  metadata require renaming in Source; the form reports this rather than leaving
  known references broken.
- Choices appear as rows inside their knot or stitch card, with their menu text
  and destination. Drag a row’s dot anywhere onto another knot’s card to reroute that choice; the
  other choices stay unchanged. Click the dot or row to select a destination from
  a compact picker, or click the destination knot on the diagram. The canvas
  stays visible throughout. A simple choice that currently continues locally
  can gain an explicit exit this way. Complex implicit weaves/returns are marked
  **Source flow**; use Source to change their structure. Multiple explicit exits
  remain individually connectable. Expressions in menu text are shown as source,
  not evaluated by the diagram.
- Use a card’s chevron to collapse its prose and choice labels. Its individual
  choice connectors remain available, with choice names in their tooltips, and
  existing arrows stay attached. Expand the card to show the labels again.
- Right-click a knot, choice row/connector, connection or function for relevant
  actions. Knots offer edit, connect, collapse and Show in Source. Choices offer
  destination selection, **Connector on left / right**, and Show choice in Source.
  Function entries open their code in Source; the Functions card can be expanded
  or collapsed. On Windows/Linux, **Shift+F10** opens the menu for the focused
  item; arrow keys move between actions, and **Escape** dismisses it and restores focus.
- Select an arrow or its label to change its destination with the same picker,
  or drag its round destination control. Existing arguments and tunnel/thread
  syntax are retained. The normal Ink compiler reports language errors.
- To add a new choice or divert, drag a card’s bottom dot to a destination.
  A compact canvas control lets you enter **Choice text** and press Enter, or
  choose **Divert**. Clicking the bottom dot instead lets you pick the destination
  from the diagram or a list. **Escape** cancels without changing Ink. Canvas
  undo/redo uses the same source history. A new divert replaces a simple existing
  exit; an existing choice weave needs its specific exits reconnected instead.
  Parameterized destinations require their arguments in Source.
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

## Narration metadata

Use the permanent **Story settings** entry above Files / Outline for artwork,
available voices and character-to-voice mappings. See [Story settings](story-settings.md)
for the complete workflow and source contract.

Expand **Section narration** on a knot or stitch for an optional default character
or explicit voice override. Select the automatic option to inherit.

Click a spoken paragraph in **Text content**. The narration row follows the caret:
choose its **Character** without leaving the writing surface. Its mapped voice
is selected automatically; **Voice** is available for an explicit exception.
The automatic option identifies its character or inherited default. Character
and voice can be reset independently. Explicit overrides get a
small gutter label; the full label is available in its tooltip. The paragraph
heading’s tooltip shows its stable ID. Optional section
properties use compact disclosure rows with the current voice/image summarized
when closed.

Each logical prose line is a narration unit. Screen wrapping does not create
another unit; Enter creates another spoken paragraph in the same section.
Inline tags stay out of the writing surface and do not split it into separate
editors. Choices and other Ink structure still separate content blocks.

Assignments are normal Ink tags, stored in the source rather than settings:

```ink
# voice: samantha
-> clinic

=== clinic ===
The room is quiet. # id: line_a734b142bc33
Did you bring the supplies? # speaker: Medic # voice: sadie # id: line_275da57064cf
The courier nods. # id: line_ebc9833a9e61
-> END
```

The controls resolve explicit paragraph voice → stitch voice → knot voice →
character mapping → story default. An override never carries into the next paragraph or sibling section.
These are application metadata conventions; Ink itself does not supply voice
inheritance. Narration tools must resolve the same scopes when choosing clips;
source voices take precedence over cast/environment fallbacks. Speech generation
remains a separate tool: the authoring controls do not call a service or
synthesize audio automatically.

Setting narration defaults adds missing stable IDs to affected prose, including
loaded includes for a story default. Existing IDs are retained. Text edits keep
the IDs, splits get a new ID, and merging paragraphs keeps the first ID. Changes
share each file's normal source undo history. Clearing a paragraph’s text also
clears its speaker/voice overrides, so empty tag lines cannot become section
defaults. Source edits update the controls
when returning to Visual; no second narration configuration is created.

Changing text, speaker or voice requires the associated audio to be regenerated
and validated by the narration tool before publishing. Stable IDs identify
lines; they do not make an old recording match revised content. Dynamic text or
tags still require runtime validation by that tool.

## Layout and settings

Dragging cards or choosing **Arrange** saves positions in `storyMap.positions`
in the existing main-story `.settings.json`. Source, template preferences and
other settings are preserved. Positions and collapsed cards are keyed by relative
filename and Ink path. `storyMap.presentation` remembers collapsed cards, choice connector sides
and the Functions card’s expansion state. Connector sides are keyed by section
and choice order, so editing earlier destinations does not reset them; inserting
or reordering choices can change their side assignments. These are view settings
and do not alter Ink or its undo history. Untitled stories keep these settings in
memory. After saving the story, subsequent diagram changes are recorded alongside it. Renaming a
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
