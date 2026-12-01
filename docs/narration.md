# Narration audio

Inkelos can record story narration through an OpenAI-compatible speech endpoint.
It records missing or changed lines and reuses unchanged clips. Dynamic paragraphs
can instead retain a request for future playback-time generation. Inkelos does not
yet generate speech while a reader plays a game.

## Connect a speech provider

Open **Story settings → Narration audio → Speech provider**.

1. Enter the full **Speech endpoint**, for example
   `https://your-server/v1/audio/speech`. Inkelos does not append an API path.
2. Enter the provider's **Model** and, if required, **API key**.
3. Choose whether to **Remember API key securely on this computer**, then
   **Save connection**. Leave the key field blank to keep an existing key;
   enter a new key to replace it, or choose **Remove API key**.

The connection belongs to this installation's local user profile and applies
across projects. It is stored in Electron's user-data `view-settings.json`, with
remembered keys encrypted through the operating system's secret storage. If
secure storage is unavailable, uncheck Remember API key to use the key for this
app session. A session key disappears when the app quits. Credentials are never
written to Ink, project settings, recordings, or player bindings.

The endpoint must accept a JSON POST with `model`, `voice`, `input` and
`response_format: "wav"`, optionally authenticated with `Authorization: Bearer`.
It must return complete PCM or floating-point WAV bytes. Provider APIs with a
different protocol need a compatible gateway. Voice IDs come from your provider;
Inkelos does not assume every service offers the same voice-list API.

## Record a story

1. In [Characters and voices](story-settings.md#characters-and-voices), add voice
   IDs and choose a default narrator voice or map characters to voices.
2. Assign characters while writing. Existing paragraph, stitch and knot voice
   overrides continue to take precedence over character mappings and the story
   default. Included files are part of the same story.
3. Choose **Generate / update audio**. Inkelos adds missing stable IDs to prose,
   saves the source, compiles an isolated snapshot, and records the emitted text.
   Save failures or compiler errors stop recording.
4. Listen to the recordings before publishing. File validation checks the WAV
   structure, not pronunciation or whether a provider spoke the right words.

The first successful recording adds `audio/**`, `story-assets.json` and
`story-assets.js` to this project's existing `webExport.include` patterns. Later
recordings respect your edits to those patterns. [Export for web](../templates/README.md)
uses those same patterns, with or without a player template.

Generated files live beside the main Ink file:

```text
story.ink
story.settings.json       # Project behavior and export choices
story.narration.json      # Generated clip fingerprints; not a player asset
story-assets.json         # Shared website player bindings
story-assets.js           # Bindings for compatible directory templates
audio/<stable-id>.wav    # One recording per prerecorded spoken line
```

Both bindings files describe the same recordings. The JSON file works with the
Dimm City shared website player; the JavaScript file works with the bundled Dimm
City template, including local-file exports. Classic remains a text player.
Existing media and seed settings in the JSON bindings are preserved. Unused audio
files are not deleted automatically; export globs copy everything they match.
Keep the generated cache with your working project if you want to reuse clips
across sessions. Deleting it causes recordings to be generated again.

## Updates when saving

**When the story is saved** has three choices:

- **Record manually**: saves never contact the speech provider. Use Generate /
  update audio when ready.
- **Ask before recording** (default): after a successful save or external source reload, show one approval
  dialog listing the new or changed lines. **Not now** keeps existing files.
- **Record automatically**: after a successful save or external source reload, record changed lines without
  asking again. Requests can incur charges with a paid provider.

This policy is saved per project in `<main-story>.settings.json`:

```json
{
    "narration": { "onSave": "ask" }
}
```

Allowed values are `manual`, `ask` and `automatic`. Another project keeps its own
policy. Automatic checks require a configured connection and assigned story
voices. Changing text, speaker, resolved voice, endpoint or model invalidates
only the affected clips. Changing a key alone does not invalidate audio.

Recording runs in the background. Editing source cancels the current batch;
a subsequent save checks the latest version. Progress and failures appear in
the existing bottom status bar and Narration audio settings. Failed or canceled
batches retain previous recordings and bindings. There are no automatic paid
retries. Once generation finishes, an active web preview is updated.

## Updates when exporting

Enable **Story settings → Web export → Update narration before exporting** to
record missing or outdated clips as part of **Export for web…**, including ZIP
exports. This is a separate opt-in from **When the story is saved**: it records
without another approval dialog, even when saves are set to Record manually.
Canceling the destination chooser does not record anything. A failed recording
stops the export and preserves the previous exported game or ZIP.

The same fingerprints, character mappings and dynamic-line rules apply. Existing
unchanged clips are reused; changed text, voices, models or missing recordings
are checked before copying. The first successful recording adds the usual audio
and bindings patterns; later exports respect your chosen copy patterns. Preview
updates never trigger export-time recording. This option defaults to `false` and
is stored as `webExport.generateNarration` beside the main Ink file. Provider
credentials remain in local app preferences.

## Dynamic text

In the visual editor, select a paragraph and enable **Generate during playback**.
Its character and voice controls continue to work normally. In source:

```ink
You have {coins} coins. # id: coin_balance # narration: dynamic # voice: samantha
```

The `narration: dynamic` tag remains in compiled content. A future supporting
player can send the actual displayed text and its resolved voice to the site's
speech service. It must use the site's own connection, not an exported author
credential. Without the explicit `voice`, ordinary voice inheritance still applies.

Dynamic paragraphs are excluded from prerecorded generation and may emit different
text under the same ID. Current bundled playback leaves them unvoiced and readable.
Removing the checkbox returns the paragraph to prerecorded narration without
changing its voice or stable ID.

## Story constraints

Extraction reads compiled Ink output, including includes and choices, rather
than sending raw Ink syntax to the provider. Spoken text needs a stable ID and
an assigned voice. A prerecorded ID must always emit the same text, speaker and
voice; mark variable text dynamic or split variants into distinct IDs.
Choice menu labels are not recordings; author spoken responses as ordinary
output with their own IDs.

The recorder explores a fixed seed with bounded choices (500 states, 100 choices
per path, and a continuation time limit). Infinite loops, unbound external
functions and incomplete exploration fail before speech requests. This is not
proof of every possible random result or game-supplied variable value. Mark those
outputs dynamic where appropriate. This app workflow does not require the
standalone Ink skill CLI.
