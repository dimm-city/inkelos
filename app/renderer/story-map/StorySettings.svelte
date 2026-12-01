<script>
    import NarrationSettings from './NarrationSettings.svelte';
    import ImageProperties from './ImageProperties.svelte';
    let { model, api } = $props();
    const story = $derived($model.story);
    let addingVoice = $state(false), addingCharacter = $state(false), voicesExpanded = $state(false), voice = $state(''), character = $state('');
    let savingExport = $state(false);
    async function setIncludeMedia(event) {
        const input = event.currentTarget, include = input.checked;
        savingExport = true;
        try { await api.setIncludeMedia(include); }
        catch (failure) { input.checked = $model.includeMedia ?? true; api.storyError(failure.message); }
        finally { savingExport = false; }
    }
    async function setExportOption(event, key) {
        const input = event.currentTarget;
        savingExport = true;
        try { await api.setExportOption({ key, value: input.checked }); }
        catch (failure) { input.checked = $model[key] ?? false; api.storyError(failure.message); }
        finally { savingExport = false; }
    }
    let previousFile;
    $effect(() => { if (story?.root.file !== previousFile) { previousFile = story?.root.file; addingVoice = addingCharacter = voicesExpanded = false; voice = character = ''; } });
    const rows = $derived(story ? [...story.characters, ...story.usedCharacters.filter(name => name !== 'Narrator' && !story.characters.some(value => value.name === name)).map(name => ({ name, voice: '' }))] : []);
    function catalog(patch) { return api.storyCatalog({ voices: story.savedVoices, characters: story.characters, ...patch }); }
    function assign(name, voice) { return catalog({ characters: story.characters.some(value => value.name === name) ? story.characters.map(value => value.name === name ? { name, voice } : value) : [...story.characters, { name, voice }] }); }
    function addCharacter(event) {
        event.preventDefault(); const name = character.trim();
        if (!name) return;
        if (story.characters.some(value => value.name === name)) return api.storyError('This character already exists.');
        if (catalog({ characters: [...story.characters, { name, voice: '' }] })) { character = ''; addingCharacter = false; }
    }
    function addVoice(event) {
        event.preventDefault(); const id = voice.trim();
        if (id && catalog({ voices: [...new Set([...story.savedVoices, id])] })) { voice = ''; addingVoice = false; }
    }
</script>
<section class="story-settings" aria-label="Story settings">
    <header><div><p class="eyebrow">Whole story</p><h1>Story settings</h1><p class="scope">{story?.title || 'Untitled story'} · Applies across all source files</p></div><button onclick={api.closeStorySettings}>← Back to editor</button></header>
    {#if $model.error}<p class="error" role="alert">{$model.error}</p>{/if}
    {#if story}
        <section class="settings-group" aria-labelledby="artwork-heading">
            <h2 id="artwork-heading">Artwork</h2>
            <div class="group-body"><ImageProperties images={story.root.images} background preview={story.imageURL} api={{ images: api.storyImages, chooseImage: api.chooseStoryImage }} /></div>
        </section>
        <section class="settings-group" aria-labelledby="voices-heading">
            <h2 id="voices-heading">Voices</h2>
            <div class="group-body">
                <label class="default-voice"><span><strong>Default narrator voice</strong><small>Fallback for characters without a voice assignment.</small></span><select aria-label="Default narrator voice" value={story.root.ownNarration.voice || ''} onchange={event => api.storyDefaults({ voice: event.currentTarget.value || null })}><option value="">No default voice</option>{#each story.voices as id}<option value={id}>{id}</option>{/each}</select></label>
                <div class="list-heading"><h3>Characters</h3><button onclick={() => addingCharacter = !addingCharacter} aria-expanded={addingCharacter}>+ Add character…</button></div>
                <p class="hint">Assign a voice once. Choose the character while writing.</p>
                {#if addingCharacter}<form onsubmit={addCharacter}><label>Character name<input bind:value={character} required /></label><button type="submit">Add character</button><button type="button" onclick={() => addingCharacter = false}>Cancel</button></form>{/if}
                {#each rows as row (row.name)}
                    <div class="character-row"><div><strong>{row.name}</strong><small>{story.usedCharacters.includes(row.name) ? 'Used in story' : 'Ready to assign'}</small></div>
                        <select aria-label={'Voice for ' + row.name} value={row.voice} onchange={event => { if (!assign(row.name, event.currentTarget.value)) event.currentTarget.value = row.voice; }}><option value="">Use story default — {story.root.ownNarration.voice || 'Not set'}</option>{#each story.voices as id}<option value={id}>{id}</option>{/each}</select>
                        <button aria-label={'Remove character ' + row.name} title={story.usedCharacters.includes(row.name) ? 'This character is used in the story' : 'Remove unused character'} disabled={story.usedCharacters.includes(row.name)} onclick={() => catalog({ characters: story.characters.filter(value => value.name !== row.name) })}>×</button>
                    </div>
                {:else}<p class="empty">No characters yet. Narrator uses the default voice above.</p>{/each}
                <details class="manage-voices" bind:open={voicesExpanded}><summary>Manage voice IDs <span>{story.voices.length}</span></summary>
                    <div class="list-heading"><h3>Voices in this story</h3><button onclick={() => addingVoice = !addingVoice} aria-expanded={addingVoice}>+ Add voice…</button></div>
                    {#if addingVoice}<form onsubmit={addVoice}><label>Voice ID<input bind:value={voice} required placeholder="Enter an ID from your narration service" /></label><button type="submit">Add voice</button><button type="button" onclick={() => addingVoice = false}>Cancel</button></form>{/if}
                    {#each story.voices as id}<div class="voice-row"><code>{id}</code>{#if story.usedVoices.includes(id)}<small>Used in story</small>{:else}<button onclick={() => catalog({ voices: story.savedVoices.filter(value => value !== id) })} aria-label={'Remove voice ' + id}>Remove</button>{/if}</div>{/each}
                    <p class="hint">Voice IDs come from your narration service. Choosing one does not generate audio.</p>
                </details>
                <details class="advanced"><summary>Advanced narration</summary><label>Default character<select aria-label="Story default character" value={story.root.ownNarration.speaker || ''} onchange={event => api.storyDefaults({ speaker: event.currentTarget.value || null })}><option value="">Narrator</option>{#each story.speakers.filter(name => name !== 'Narrator') as name}<option value={name}>{name}</option>{/each}</select></label></details>
                <p class="hint">Voice changes require audio regeneration before publishing.</p>
            </div>
        </section>
        <section class="settings-group" aria-labelledby="export-heading">
            <h2 id="export-heading">Web export</h2>
            <div class="group-body">
                <label class="export-media"><input type="checkbox" checked={$model.includeMedia ?? true} disabled={savingExport} onchange={setIncludeMedia} /><span><strong>Include story media</strong><small>Copy files in the story’s media folder when exporting.</small></span></label>
                <p class="hint">Controls <code>media/**</code> in the export patterns. Other patterns are preserved. When off, media must already be present at the destination; existing files are left in place.</p>
                <label class="export-media export-option"><input type="checkbox" checked={$model.generateNarration ?? false} disabled={savingExport} onchange={event => setExportOption(event, 'generateNarration')} /><span><strong>Update narration before exporting</strong><small>Record missing or outdated clips using your speech connection. Unchanged clips are reused.</small></span></label>
                <p class="hint">Saves the story first. Recording may incur provider charges; a recording failure stops the export. Does not affect preview updates.</p>
                <label class="export-media export-option"><input type="checkbox" checked={$model.zip ?? false} disabled={savingExport} onchange={event => setExportOption(event, 'zip')} /><span><strong>Save export as ZIP</strong><small>Package the story and selected export files in one archive instead of a folder.</small></span></label>
            </div>
        </section>
        {#key story.root.file}<NarrationSettings {api} />{/key}
        <p class="source-note">Voice and artwork tags in: <code>{story.root.filename}</code></p>
    {/if}
</section>
<style>
    .story-settings { box-sizing: border-box; max-width: 820px; margin: 0 auto; padding: 24px; color: var(--ui-text); font: 13px/1.5 system-ui, sans-serif; }
    header, .list-heading { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
    header { align-items: start; margin-bottom: 24px; } header > div { min-width: 0; }
    h1 { margin: 0; font-size: 23px; } h2 { margin: 0; padding: 12px 16px; background: var(--ui-raised); border-bottom: 1px solid var(--ui-border); font-size: 15px; } h3 { margin: 0; font-size: 13px; }
    p { margin: 0; } .eyebrow { color: var(--ui-muted); font-size: 10px; letter-spacing: .07em; text-transform: uppercase; } .scope { color: var(--ui-muted); font-size: 12px; margin-top: 5px; overflow-wrap: anywhere; }
    .settings-group { border: 1px solid var(--ui-border); border-radius: 7px; margin-bottom: 20px; overflow: hidden; background: var(--ui-surface); } .group-body { padding: 16px; }
    .export-media { flex-direction: row; align-items: start; gap: 9px; } .export-media input { flex: 0 0 auto; min-height: auto; margin: 3px 0 0; }
    .export-option { margin-top: 16px; padding-top: 16px; border-top: 1px solid var(--ui-border); }
    .default-voice { display: grid; grid-template-columns: minmax(0,1fr) minmax(140px,42%); gap: 12px; align-items: center; padding-bottom: 16px; margin-bottom: 16px; border-bottom: 1px solid var(--ui-border); }
    small { display: block; color: var(--ui-muted); font-size: 11px; font-weight: 400; } .hint, .empty, .source-note { color: var(--ui-muted); font-size: 11px; margin-top: 8px; } .source-note { overflow-wrap: anywhere; }
    .character-row { display: grid; grid-template-columns: minmax(80px,1fr) minmax(130px,1.3fr) 28px; align-items: center; gap: 10px; padding: 11px 0; border-bottom: 1px solid var(--ui-border); } .character-row strong { overflow-wrap: anywhere; }
    .character-row > button { border: 0; background: transparent; padding: 2px; font-size: 18px; }
    .voice-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 36px; border-bottom: 1px solid var(--ui-border); } .voice-row code { overflow-wrap: anywhere; }
    .manage-voices, .advanced { padding-top: 12px; margin-top: 12px; border-top: 1px solid var(--ui-border); } summary { color: var(--ui-muted); cursor: pointer; font-size: 12px; } summary span { margin-left: 6px; } details .list-heading, .advanced label { margin-top: 12px; }
    form { display: flex; align-items: end; flex-wrap: wrap; gap: 8px; padding: 10px; margin: 10px 0; border-radius: 5px; background: var(--ui-raised); } label { display: flex; flex-direction: column; gap: 5px; min-width: 0; font-size: 12px; } form label { flex: 1 1 160px; }
    button, input, select { box-sizing: border-box; min-width: 0; max-width: 100%; min-height: 30px; padding: 6px 9px; border: 1px solid var(--ui-border); border-radius: var(--ui-radius); color: var(--ui-text); background: var(--ui-surface); font: inherit; color-scheme: var(--ui-color-scheme); } button { cursor: pointer; font-size: 11px; } button:hover { background: var(--ui-hover); } button:disabled { opacity: .45; cursor: default; }
    .error { padding: 10px 12px; margin-bottom: 16px; color: var(--ui-error); border-left: 3px solid var(--ui-error); background: var(--ui-surface); overflow-wrap: anywhere; }
    @container (max-width: 420px) { .story-settings { padding: 16px; } header { flex-wrap: wrap; } .default-voice { grid-template-columns: 1fr; } .character-row { grid-template-columns: minmax(0,1fr) 28px; } .character-row select { grid-column: 1; grid-row: 2; } .character-row > button { grid-column: 2; grid-row: 1; } }
</style>
