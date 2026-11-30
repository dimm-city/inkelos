<script>
    let { node, block = null, caret = 0, api } = $props();
    const paragraph = $derived(block?.paragraphs?.find(p => caret >= p.from && caret <= p.from + p.text.length));
    const own = $derived(block ? paragraph?.own || {} : node?.ownNarration || {});
    const inherited = $derived(block ? block.defaults || {} : node?.inheritedNarration || {});
    const options = $derived(node?.narrationOptions || { speakers: [], voices: [] });
    const prefix = $derived(block ? 'paragraph' : 'default');
    let expanded = $state(false);
    let selectedNode;
    $effect(() => { if (selectedNode !== node?.id) { selectedNode = node?.id; expanded = false; } });
    function change(event, key) {
        const value = event.currentTarget.value.trim();
        const changed = block
            ? api.paragraphNarration(block, paragraph.index, { [key]: value || null })
            : api.narrationDefaults({ [key]: value || null });
        if (!changed) event.currentTarget.value = own[key] || inherited[key] || '';
        else if (!value) event.currentTarget.value = inherited[key] || (key === 'speaker' ? 'Narrator' : '');
    }
    function reset() {
        if (block) api.paragraphNarration(block, paragraph.index, { speaker: null, voice: null });
        else api.narrationDefaults({ speaker: null, voice: null });
    }
</script>
{#snippet fields()}
        <div class="narration-heading"><strong>{block ? paragraph ? `Narration · Paragraph ${block.paragraphs.indexOf(paragraph) + 1}` : 'Narration · Select a paragraph' : 'Default narration'}</strong>
            <button disabled={(!!block && !paragraph) || (!own.speaker && !own.voice)} onclick={reset}>{block ? 'Use section defaults' : 'Use inherited defaults'}</button>
        </div>
        <div class="narration-fields">
            <label>Speaker<input aria-label={block ? 'Paragraph speaker' : 'Default speaker'} list={prefix + '-speakers'} value={own.speaker || inherited.speaker || 'Narrator'} disabled={!!block && !paragraph} onchange={e => change(e, 'speaker')} /></label>
            <label>Voice ID<input aria-label={block ? 'Paragraph voice' : 'Default voice'} list={prefix + '-voices'} value={own.voice || inherited.voice || ''} placeholder="Enter a voice ID" disabled={!!block && !paragraph} onchange={e => change(e, 'voice')} /></label>
        </div>
        <datalist id={prefix + '-speakers'}>{#each options.speakers as speaker}<option value={speaker}></option>{/each}</datalist>
        <datalist id={prefix + '-voices'}>{#each options.voices as voice}<option value={voice}></option>{/each}</datalist>
        <p class="narration-hint">{own.voice ? 'Voice override' : inherited.voice ? `Inherited voice: ${inherited.voice}` : 'No voice selected'}{#if paragraph?.id} · Line ID: {paragraph.id}{/if}. Audio is generated separately; regenerate after changing text or voice.</p>
{/snippet}
<section class:paragraph-controls={!!block} class="narration-controls" aria-label={block ? 'Paragraph narration' : 'Narration defaults'}>
    {#if block}
        {@render fields()}
    {:else}
        <details bind:open={expanded}>
            <summary>{node?.kind === 'Story entry' ? 'Story narration' : 'Narration defaults'}</summary>
            {#if expanded}{@render fields()}{/if}
        </details>
    {/if}
</section>
<style>
    .narration-controls { min-width: 0; align-self: start; color: var(--ui-text); font: 12px/1.5 system-ui, sans-serif; }
    .paragraph-controls { padding: 10px 16px; background: var(--ui-raised); border-bottom: 1px solid var(--ui-border); }
    summary { min-height: 32px; padding: 6px 0; box-sizing: border-box; cursor: pointer; font-size: 13px; font-weight: 600; }
    .narration-heading { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px; margin: 6px 0; }
    .narration-fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
    label { display: flex; flex-direction: column; gap: 4px; font-size: 11px; }
    input, button { box-sizing: border-box; min-width: 0; max-width: 100%; min-height: 30px; padding: 5px 8px; border: 1px solid var(--ui-border); border-radius: var(--ui-radius); background: var(--ui-surface); color: var(--ui-text); font: inherit; color-scheme: var(--ui-color-scheme); }
    input { width: 100%; }
    button { cursor: pointer; font-size: 11px; } button:hover { background: var(--ui-hover); } button:disabled { opacity: .5; cursor: default; }
    .narration-hint { margin: 7px 0 0; font-size: 11px; color: var(--ui-muted); overflow-wrap: anywhere; }
    @container (max-width: 380px) { .narration-fields { grid-template-columns: minmax(0, 1fr); } }
</style>
