<script>
    let { node, block = null, caret = 0, api } = $props();
    const paragraph = $derived(block?.paragraphs?.find(p => caret >= p.from && caret <= p.from + p.text.length));
    const own = $derived(block ? paragraph?.own || {} : node?.ownNarration || {});
    const inherited = $derived(block ? block.defaults || {} : node?.inheritedNarration || {});
    const options = $derived(node?.narrationOptions || { speakers: [], voices: [] });
    const prefix = $derived(block ? 'paragraph' : 'default');
    let expanded = $state(false), pending = $state(null);
    const currentValue = key => own[key] || inherited[key] || (key === 'speaker' ? 'Narrator' : '');
    let selectedNode;
    $effect(() => { if (selectedNode !== node?.id) { selectedNode = node?.id; expanded = false; pending = null; } });
    function change(event, key) {
        if (pending !== key) return;
        pending = null;
        const value = event.currentTarget.value.trim();
        const changed = block
            ? api.paragraphNarration(block, paragraph.index, { [key]: value || null })
            : api.narrationDefaults({ [key]: value || null });
        if (!changed) event.currentTarget.value = own[key] || inherited[key] || '';
        else if (!value) event.currentTarget.value = inherited[key] || (key === 'speaker' ? 'Narrator' : '');
    }
    function keydown(event, key) {
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); event.currentTarget.value = currentValue(key); pending = null; }
    }
    function typing(event, key) { pending = event.currentTarget.value === currentValue(key) ? null : key; }
    function reset() {
        if (block) api.paragraphNarration(block, paragraph.index, { speaker: null, voice: null });
        else api.narrationDefaults({ speaker: null, voice: null });
    }
</script>
{#snippet resetButton()}
    <button disabled={(!!block && !paragraph) || (!own.speaker && !own.voice)} onclick={reset}>{block ? 'Use section defaults' : 'Use inherited defaults'}</button>
{/snippet}
{#snippet fields()}
    {#if block}
        <div class="narration-heading">
            <strong title={paragraph?.id ? `Stable line ID: ${paragraph.id}` : undefined}>{paragraph ? `Narration · Paragraph ${block.paragraphs.indexOf(paragraph) + 1}` : 'Narration · Select a paragraph'}</strong>
            {@render resetButton()}
        </div>
    {/if}
    <div class="narration-fields">
        <label>Speaker<input aria-label={block ? 'Paragraph speaker' : 'Default speaker'} list={prefix + '-speakers'} value={own.speaker || inherited.speaker || 'Narrator'} disabled={!!block && !paragraph} oninput={e => typing(e, 'speaker')} onkeydown={e => keydown(e, 'speaker')} onchange={e => change(e, 'speaker')} /></label>
        <label>Voice ID<input aria-label={block ? 'Paragraph voice' : 'Default voice'} list={prefix + '-voices'} value={own.voice || inherited.voice || ''} placeholder="Enter a voice ID" disabled={!!block && !paragraph} oninput={e => typing(e, 'voice')} onkeydown={e => keydown(e, 'voice')} onchange={e => change(e, 'voice')} /></label>
    </div>
    <datalist id={prefix + '-speakers'}>{#each options.speakers as speaker}<option value={speaker}></option>{/each}</datalist>
    <datalist id={prefix + '-voices'}>{#each options.voices as voice}<option value={voice}></option>{/each}</datalist>
    <div class="narration-footer">
        <p class="narration-hint">{pending ? 'Enter to apply · Esc to cancel' : own.voice ? 'Custom voice' : inherited.voice ? 'Inherited voice' : 'No voice assigned'}</p>
        {#if !block}{@render resetButton()}{/if}
    </div>
{/snippet}
<section class:paragraph-controls={!!block} class="narration-controls" aria-label={block ? 'Paragraph narration' : 'Narration defaults'}>
    {#if block}
        {@render fields()}
    {:else}
        <details bind:open={expanded}>
            <summary>{node?.kind === 'Story entry' ? 'Story narration' : 'Narration defaults'}<span class="summary-value" title={own.voice || inherited.voice || ''}>{own.voice || inherited.voice || 'Not set'}</span></summary>
            {#if expanded}<div class="default-fields">{@render fields()}</div>{/if}
        </details>
    {/if}
</section>
<style>
    .narration-controls { min-width: 0; box-sizing: border-box; color: var(--ui-text); font: 12px/1.5 system-ui, sans-serif; }
    .narration-controls:not(.paragraph-controls) { padding: 6px 0; border-bottom: 1px solid var(--ui-border); }
    .paragraph-controls { flex: 0 0 auto; align-self: stretch; padding: 8px 12px; background: var(--ui-raised); border-bottom: 1px solid var(--ui-border); }
    summary { min-height: 30px; padding: 5px 0; box-sizing: border-box; cursor: pointer; font-size: 12px; font-weight: 600; }
    .summary-value { float: right; max-width: 50%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--ui-muted); font-size: 11px; font-weight: 400; }
    .default-fields { padding: 4px 0; }
    .narration-heading, .narration-footer { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px; }
    .narration-heading { margin-bottom: 6px; }
    .narration-footer { margin-top: 5px; }
    .narration-fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
    label { display: flex; flex-direction: column; gap: 3px; font-size: 11px; }
    input, button { box-sizing: border-box; min-width: 0; max-width: 100%; min-height: 28px; padding: 4px 7px; border: 1px solid var(--ui-border); border-radius: var(--ui-radius); background: var(--ui-surface); color: var(--ui-text); font: inherit; color-scheme: var(--ui-color-scheme); }
    input { width: 100%; }
    button { cursor: pointer; font-size: 11px; } button:hover { background: var(--ui-hover); } button:disabled { opacity: .5; cursor: default; }
    .narration-hint { margin: 0; font-size: 11px; color: var(--ui-muted); }
    @container (max-width: 380px) { .narration-fields { grid-template-columns: minmax(0, 1fr); } }
</style>
