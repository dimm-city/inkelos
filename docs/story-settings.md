# Story settings

Choose **Story settings** above Files / Outline, from either Source or Visual.
It configures the whole story, including loaded `INCLUDE` files, without changing
the current file or the Debug / Preview playthrough. **Back to editor** restores
the previous authoring view. Files organize source; they are not separate stories
or another narration inheritance level.

## Artwork

**Choose image…** imports artwork into `media/` beside the saved main Ink file.
The thumbnail and filename show the selected image. **Replace image…** changes
it; **Remove** returns to the template's default artwork. Supporting templates
use this image behind the story. It does not create a separate cover screen.

Knot and stitch **Content image** controls remain in their local properties,
with alternative text and a visible caption. These illustrations are independent
of the story-wide background. Image paths are relative to the main source file,
including when their tags are in an included file.

## Characters and voices

1. Expand **Manage voice IDs**, then **Add voice…** for IDs supplied by your
   narration service. Unused saved IDs remain available. IDs already used in
   loaded source or character mappings are also shown; catalog membership is
   not required to read existing source. This list is not a provider inventory.
2. Select the **Default narrator voice**, which is also the fallback for an
   unmapped character.
3. **Add character…**, then select its voice. For example, map Medic to `sadie`.
   Characters found in source appear here even before an explicit mapping exists.
4. In Visual, select a paragraph and choose **Character**. Its **Voice** starts
   at the automatic option, identifying the character or default it uses.
   To assign the same character to a whole knot or stitch, expand **Section
   narration** and choose **Default character** once.

Change **Voice** only for an exception. Selecting its automatic option removes
that voice override without resetting the character. Character and voice inherit
independently. Changing a character mapping updates inherited assignments across
all included files, while explicit voice overrides remain intact. A used
character cannot be removed until its source assignments are changed.

Voice precedence is: explicit paragraph voice → stitch voice → knot voice →
character mapping → story default. Character assignment inherits from paragraph
to stitch, knot, then story (normally Narrator). **Advanced narration** in Story
settings exposes the less common story-wide default character.

These controls assign metadata; choosing a voice alone does not contact a provider.
Use **Narration audio** below to configure a local speech connection, generate
recordings, and choose whether saves record automatically or ask for approval.
Changing a selected voice invalidates its old recording even when the words are
unchanged. See the [narration guide](narration.md) for setup, output files, export
and dynamic text.

## Web export

**Include story media** controls whether `media/**` is in this project's export
patterns. It starts enabled for new projects and projects without saved patterns.
Turn it off when the destination already has the artwork. Re-exporting then leaves
existing destination media alone. Other patterns, including narration audio, are
unchanged. The choice is saved in `<main-story>.settings.json`; untitled stories
keep it for the session and save it with the first source save.

This checkbox controls the exact `media/**` pattern. Other custom patterns can
still select media files. See [export settings](../templates/README.md) for advanced
patterns and exports without a player template.

**Update narration before exporting** records missing or outdated clips before
**Export for web…** copies the files. It saves the story and adds missing line IDs
first, reuses unchanged recordings, and stops the export if recording fails or is
canceled. Configure the speech connection in **Narration audio** below. This
option is off by default, independent of the save-time narration policy, and may
incur provider charges when enabled. Dynamic paragraphs remain unrecorded.

**Save export as ZIP** changes Export for web… to a ZIP save dialog. The archive
contains the same selected template, compiled data and matching files, with their
relative paths intact. Extract it before opening the game or uploading the files.
It packages a fresh export, without unrelated files from a previous export folder.
A failed export preserves the previous ZIP. This option also starts off.

Both choices belong to the project and persist across app restarts and Save As.
They do not affect Debug, live Preview, or the separate raw JSON export.

## Source and save behavior

The main source holds the available voices and character mappings as ordinary
Ink tags, before its includes and content. `character_voice` contains a JSON pair
of character name and voice ID; the editor escapes Ink-special characters:

```ink
# voice: samantha
# voice_option: samantha
# voice_option: sadie
# character_voice: \["Medic","sadie"\]
INCLUDE clinic.ink
-> clinic
```

The included file identifies the character, rather than repeating its voice:

```ink
=== clinic ===
# speaker: Medic
The lamp is lit. # id: clinic_lamp
Speak quietly. # id: clinic_quiet # voice: samantha
-> END
```

`clinic_lamp` uses Sadie; `clinic_quiet` explicitly uses Samantha. An empty voice
in a character's mapping uses the story fallback. Character names match exactly.
The catalog is not a voice alias system: explicit `voice` tags remain raw IDs.

Source and Visual edit the same documents with normal dirty state, recovery,
save, and per-file undo. Setting defaults or mappings adds missing stable IDs
to affected prose across loaded files. Existing IDs remain unchanged. Catalog-only
voice additions do not alter paragraph assignments. Multi-file edits retain each
file's own undo history; they are not one project-wide undo transaction.

Use a player that supports these tags; audio generation is available directly in Inkelos.
The bundled Dimm City player supports character mappings. Existing editable
template copies are preserved on app updates: import a fresh template ZIP from
the release, or regenerate your project template with the updated Ink skill.
Then select that copy and make a full web export. Classic remains a text player.
