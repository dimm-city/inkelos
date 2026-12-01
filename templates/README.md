# Web templates

Templates are standalone directories, separate from Inky's core application.

| Template | Description |
| --- | --- |
| [Classic](classic/) | Inky's original web player, selected by default. |
| [Dimm City](dimm-city/) | Illustrated player with System, Paper and Neon appearances, save/load, rewind and transcript. |

## Download and use

Classic is built into Inky; no download is needed. Other authors can distribute
templates as ZIP files. Extract the ZIP and locate the folder containing
`index.html` and the template's assets.

Current template ZIPs are attached to [Inkelos releases](https://github.com/dimm-city/inkelos/releases).
Import a fresh copy to receive updated player features while preserving an older
customized copy.

Dimm City is included with Inkelos and automatically copied into your global
template library the first time you open the chooser. Copies are editable and
shared by all projects. Existing folders are preserved, so app updates do not
overwrite your customizations. Classic remains the default until you select a
different template. Removing a bundled copy restores it when you next restart
Inkelos and open the chooser. The bundled Dimm City player comes from the Dimm City Ink
skill and includes its cover art, local fonts and notices; ordinary text-only
stories do not need the skill's CLI or a speech service.

1. Open **File → Web templates…**. Choose Classic, an imported template, or
   **Use external folder…** to reference a template in any accessible location.
   The chooser shows the selected folder's full location.
2. **Import folder…** starts in Downloads (or your home folder when unavailable)
   and copies an extracted template into your per-user library.
   Existing names are kept: another copy receives a numbered suffix. Imports
   remain in the library even if you cancel the chooser. **Open library folder**
   lets you edit or remove those copies; returning to Inky refreshes the list.
   External folders are used in place;
   their source edits remain available without importing again.
   Click **Use template** to apply the highlighted choice to this project, or
   **Cancel** to leave its selection unchanged. A missing folder remains visible;
   use **Use external folder…** to locate it or choose another template.
3. Choose **File → Export for web…** and select a dedicated output folder, creating
   one in the native folder picker if needed. For a new export, the picker
   starts in your project folder: create and select a `web` subfolder. Do not
   select a folder containing your Ink source or template. Export copies the
   complete player, story and assets.
4. On the first export or a new destination, the completion dialog names the folder
   and offers **Open exported game**. The command is also available in File. Repeat
   exports to the same folder finish without another completion dialog.
5. Edit your story, **Export for web…** again to the preselected folder, then refresh
   its browser tab, or enable [live browser preview](#live-browser-preview) for automatic updates. Use the same full export after changing templates or artwork.

**Classic (built-in)** uses the original player without selecting a folder.
The **Debug** pane keeps its existing presentation. **Preview** previews the selected
template inside Inky; **Open in browser** opens the same local preview separately.

Installing a template does not run installation scripts. Preview runs the template
as a sandboxed web page, without access to Inky's editor or host APIs.
Full exports overwrite template
files but preserve unrelated destination files; they do not prune obsolete assets.
Edit the template source and re-export rather than editing generated layout files.
Browser saves depend on the player, compiled content and file location.

## Story artwork

Open **Story settings** above Files / Outline to choose the story's cover/background.
Open a knot, stitch or other content card's properties to set its **Content image**,
alternative text and visible caption. **Choose image…** copies an external image
into `media/` beside the main Ink file without overwriting existing files. An image
already inside the project can be used directly. Save the story to update Preview.

These properties are ordinary Ink tags in the source, editable from either view:

```ink
# title: A night in the city
# background: media/city.png
-> arrival

=== arrival ===
# IMAGE: media/doorway.webp
# ALT: A lit doorway at the end of a dark alley.
# scene_description: Someone has left the light on.
The door is open.
-> END
```

Dimm City uses the global `background` tag for the full-page artwork and `IMAGE`
for the smaller scene figure. Without a background tag it uses the bundled art.
Figures and captions persist until replaced, explicitly cleared (`# IMAGE:`), or
a changed `# scene:` starts a new scene. Provide meaningful alternative text and
a caption for narrative images; the background is decorative.

Use literal local PNG, JPEG, WebP, GIF or AVIF paths with `/` separators, relative
to the **main** Ink file, including tags in included files. Preview and full web
export use project-relative paths. Preview resolves referenced images; web export
copies the files matched by `webExport.include`, which defaults to `media/**`.
Add a pattern for artwork stored elsewhere. Template files are copied when
`includeTemplate` is enabled.
Preview reports missing images, image symlinks, paths outside the project and
dynamic image tags. Other templates may interpret
these tags differently. Keep the image files with the source when sharing a project.
Content-only export does not copy artwork; use a full export after image changes.
Existing customized library templates are preserved: import the updated Dimm City
template separately if your library has an older copy of its player.

## Live browser preview

Select **Preview** above the right pane to preview the selected template in Inky.
The first selection starts a local preview of the saved source without opening a
browser or saving edits automatically. Save an untitled story first. **Debug** and
**Preview** keep independent playthroughs; switching modes does not transfer progress.
Use **Web options → Open in browser**, also available in File, to open the preview externally.
Preview messages share the bottom status bar with compile and file status.

Saving the main story or an include automatically rebuilds and updates that tab.
Successful source changes from another editor are also detected, including
referenced includes outside the main directory. Unsaved typing alone is not
published. If a disk change conflicts with unsaved Inky edits, resolve it and
save the project to resume preview updates.

Preview uses a private temporary export served only on this computer. It does
not change your publishing folder or export preferences. Closing the project stops
the server and removes its temporary files. Switching back to Debug keeps Preview alive
so its playthrough is retained. Preview starts only when requested in each project
session. It does not enable LAN/phone
access or watch template HTML, CSS, JavaScript or artwork. Changing the selected
template rebuilds and reloads the preview. **Rewind** remains available in both
modes: it restarts Debug or reloads Preview without changing the other playthrough.
A web template may restore its own browser save when reloaded.
After editing template assets, save the project to rebuild the temporary export,
then use **Rewind** or refresh the external browser to load those assets.

Classic preserves compatible play progress and regenerates the current turn,
including updated prose and choice labels. Earlier displayed turns remain as
previously read. Structural edits can invalidate a checkpoint: the browser keeps
the running game and offers **Restart preview** to apply the new version from
the beginning. Progress retention is best effort, not a save-migration guarantee.
A compile error also keeps the last successful game; fix the source and save
again. Preview does not overwrite the player's browser saves.

Healthy status notices disappear after a few seconds. **Hide** dismisses a notice
without changing the game; **Restart preview** is shown only when an update
cannot preserve progress, and starts the updated story from the beginning.

Other templates reload normally unless their player implements the optional
update hook below; their own startup behavior determines progress after reload.
A template's Content Security Policy must allow its same-origin preview script
and EventSource connection. Inky does not relax template security policies.

### Supporting live story updates in a template

The local server injects a preview client before player startup. Normal exports
do not contain that client. A player can opt in without depending on preview:

```js
if (window.inkyPreview) {
    window.inkyPreview.accept(async compiledStory => {
        // Prepare a new inkjs.Story(compiledStory), restore a compatible
        // checkpoint, regenerate the current view, then commit the update.
        // Throw to retain the running game and offer Restart preview.
    });
}
```

The callback receives compiled Ink JSON and may return a promise. It owns its
runtime, external bindings, seed, buffered text, reading position, history and
media. Validate a candidate before replacing the working story; reject errors,
approximated paths or other incompatible state. Saving a pre-turn checkpoint
lets the player regenerate changed text and choices: loading only the state
after a menu was generated retains its old labels. Do not overwrite ordinary
release saves with temporary preview checkpoints. See [Classic's player](classic/main.js)
for a working implementation. Templates without the hook need no changes for
automatic reloads.

### Project preferences

Inky saves the template and last successful full-export association in the
existing `<main-story>.settings.json` beside the main Ink file. No manual JSON
editing is required. For example:

```json
{
    "webExport": {
        "template": "template",
        "directory": "web",
        "script": "story.js",
        "includeTemplate": true,
        "generateNarration": false,
        "zip": false,
        "include": ["media/**"]
    }
}
```

**Export for web…** always writes compiled story data. Settings in this
project file control what is copied alongside it. **Story settings → Web export →
Include story media** adds or removes `media/**` without editing this file or
changing other patterns. Advanced patterns remain editable in the project file:

- `includeTemplate` copies the selected player, runtime, HTML, styles and fonts.
  It defaults to `true`. Set it to `false` to export data and matching files for
  a website that already has a shared player. This writes `story.js`, or the
  saved `script` filename, without copying a template.
- `include` lists glob patterns relative to the main Ink file's directory.
  It defaults to `["media/**"]`; `[]` copies no extra project files. Matches are
  copied as-is with the same relative paths. For example, use
  `["media/**", "audio/**", "story-assets.json"]` for prepared site assets.
  There is no image, narration or binding interpretation. Patterns select what
  gets copied, so include only public files. Symlinks and paths outside the
  project are rejected; unmatched patterns copy nothing. Existing unrelated
  destination files are preserved.
- `generateNarration` records missing or outdated narration before exporting,
  using the installation's speech connection. It defaults to `false`. Enable
  **Story settings → Web export → Update narration before exporting** to use it;
  [narration setup and recording rules](../docs/narration.md#updates-when-exporting)
  apply. Unchanged clips are reused, and failed or canceled recording stops export.
- `zip` defaults to `false`. **Save export as ZIP** in the same settings changes
  the destination chooser from a folder to a ZIP file. The ZIP contains a fresh
  export with the same relative file paths, rather than the contents of an existing
  output folder. Extract it to play or publish. A failed export leaves a previous
  ZIP intact; exporting a ZIP does not replace the saved folder association.

The File menu and Web options menu use this same export workflow
(**Ctrl+Alt+S**, or **Cmd+Alt+S** on macOS). Set `includeTemplate` to `false` for
content-only exports; set `include` to `[]` to update only compiled story data.
Files already at the destination are left in place. If you omit story media,
those files must already be available at the destination for the game to use them.

**Export to JSON…** remains a separate, raw compiled-file export with no extra
files. Preview always builds its player and story in a private folder,
independently of publishing settings.

`template` is a folder path or `null` for Classic. `directory` is the successful
export folder; `script` is the actual generated JavaScript filename, which can
be source-derived for Classic. Paths inside the project are stored relative to
the main Ink file; external paths remain absolute and machine-specific. Sharing
settings does not install an external template on another machine.

An untitled story keeps the choice for the session and stores it when first saved.
Other existing settings are preserved. If JSON is malformed or settings cannot be
written, Inky reports that the selection is session-only instead of overwriting
the file. Missing template folders remain selected and identifiable; choose their
new location or deliberately select Classic. A failed or canceled export retains
the last successful destination. JSON export uses its own file suggestion.

## Create a template

Create a dedicated folder containing:

- `index.html`, with local references to the player, CSS and any assets.
- Your browser player, which reads the global `storyContent` compiled Ink data.
- All required images, fonts, stylesheets, scripts and redistribution notices.

Inky supplies `ink.js` (its installed inkjs runtime) and `story.js` (the compiled
story) for custom templates. Do not include those generated files in the source
folder. A basic HTML shell can load them with:

```html
<script src="ink.js"></script>
<script src="story.js"></script>
<script src="player.js"></script>
```

The optional `##STORY TITLE##` and `##JAVASCRIPT FILENAME##` slots in `index.html`
are replaced at export. The filename slot also works with the built-in export's
historical naming. A player can instantiate `new inkjs.Story(storyContent)` and
implement its own presentation and storage. Inky does not prescribe player DOM
IDs, theme names, a metadata manifest or executable build hooks.

All source files and subdirectories are copied, including notices: keep private
files and output directories outside the template. Nested source symlinks and
destination symlinks, including the export folder itself, are rejected.
Use local browser-compatible script/resource references for offline play.
Ordinary exports are static files; live preview serves a separate temporary copy.
Export to a separate folder and keep edits in the template sources. JSON export and the native testing pane are unchanged.

## Development

`templates/classic` is the single source of the default player. Packaged apps
copy this `templates` directory into their resources folder; development builds
read it directly from the repository.

Run the filesystem, project-settings, preview and player tests with the existing Mocha
runner (Node.js 24 or newer):

```sh
cd app
npm ci
npm test
```

The test workflow runs this command on Linux, macOS and Windows. It uses no
signing credentials and does not build or publish releases. Native dialogs and
OS browser launching still need app smoke tests on each platform.

`app/test/test.js` is the old Spectron application suite. Spectron is no longer
an installed dependency; that file is retained for a separate migration and is
not included in the unit-test command.

