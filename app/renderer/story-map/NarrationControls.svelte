<script>
    let { node, block = null, caret = 0, api } = $props();
    const paragraph = $derived(block?.paragraphs?.find(p => caret >= p.from && caret <= p.from + p.text.length));
    const own = $derived(block ? paragraph?.own || {} : node?.ownNarration || {});
    const inherited = $derived(block ? block.defaults || {} : node?.inheritedNarration || {});
    const automatic = $derived((block ? paragraph?.automaticNarration : node?.automaticNarration) || inherited);
    const parentCharacter = $derived((block ? block.context?.speaker : node?.inheritedContext?.speaker) || inherited.speaker || 'Narrator');
    const options = $derived(node?.narrationOptions || { speakers: [], voices: [] });
    const voiceLabel = $derived((automatic.voiceOrigin?.startsWith('Character:') ? 'Use character voice — ' + automatic.speaker : 'Use ' + (automatic.voiceOrigin || 'inherited voice').toLowerCase()) + (automatic.voice ? ' · ' + automatic.voice : ' · Not set'));
    let expanded = $state(false), selectedNode;
    $effect(() => { if (selectedNode !== node?.id) { selectedNode = node?.id; expanded = false; } });
    function change(event, key) {
        const value = event.currentTarget.value || null;
        const changed = block ? api.paragraphNarration(block, paragraph.index, { [key]: value }) : api.narrationDefaults({ [key]: value });
        if (!changed) event.currentTarget.value = own[key] || '';
    }
</script>
{#snippet fields()}
    {#if block}<div class="narration-heading"><strong title={paragraph?.id ? `Stable line ID: ${paragraph.id}` : undefined}>{paragraph ? `Narration · Paragraph ${block.paragraphs.indexOf(paragraph) + 1}` : 'Narration · Select a paragraph'}</strong><span>{own.voice ? 'Voice override' : 'Automatic voice'}</span></div>{/if}
    <div class="narration-fields">
        <label>{block ? 'Character' : 'Default character'}<select aria-label={block ? 'Paragraph character' : 'Default character'} value={own.speaker || ''} disabled={!!block && !paragraph} onchange={event => change(event, 'speaker')}><option value="">Use {block ? 'section' : 'parent'} character — {parentCharacter}</option>{#each options.speakers as name}<option value={name}>{name}</option>{/each}</select></label>
        <label>{block ? 'Voice' : 'Voice override'}<select aria-label={block ? 'Paragraph voice' : 'Default voice'} value={own.voice || ''} disabled={!!block && !paragraph} onchange={event => change(event, 'voice')}><option value="">{voiceLabel}</option>{#each options.voices as voice}<option value={voice}>{voice}</option>{/each}</select></label>
    </div>
    {#if block}<label class="dynamic-mode"><input type="checkbox" aria-label="Generate narration during playback" checked={own.narration === 'dynamic'} disabled={!paragraph} onchange={event => { const changed = api.paragraphNarration(block, paragraph.index, { narration: event.currentTarget.checked ? 'dynamic' : null }); if (!changed) event.currentTarget.checked = own.narration === 'dynamic'; }} />Generate during playback<span>Dynamic text · Future player support</span></label>{/if}
    <p class="narration-hint">{own.voice ? 'Explicit voice override' : automatic.voiceOrigin || 'Inherited voice'}{automatic.voice || own.voice ? ' · ' + (own.voice || automatic.voice) : ' · No voice assigned'}</p>
{/snippet}
<section class:paragraph-controls={!!block} class="narration-controls" aria-label={block ? 'Paragraph narration' : 'Narration defaults'}>
    {#if block}{@render fields()}{:else}<details bind:open={expanded}><summary>Section narration<span class="summary-value">{node?.narration?.speaker || parentCharacter}{node?.narration?.voice ? ' · ' + node.narration.voice : ''}</span></summary>{#if expanded}<div class="default-fields">{@render fields()}</div>{/if}</details>{/if}
</section>
<style>
    .narration-controls { min-width: 0; box-sizing: border-box; color: var(--ui-text); font: 12px/1.5 system-ui, sans-serif; }
    .narration-controls:not(.paragraph-controls) { padding: 6px 0; border-bottom: 1px solid var(--ui-border); }
    .paragraph-controls { flex: 0 0 auto; align-self: stretch; padding: 8px 12px; background: var(--ui-raised); border-bottom: 1px solid var(--ui-border); }
    summary { min-height: 30px; padding: 5px 0; box-sizing: border-box; cursor: pointer; font-size: 12px; font-weight: 600; }
    .summary-value { float: right; max-width: 60%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--ui-muted); font-size: 11px; font-weight: 400; }
    .default-fields { padding: 4px 0; }
    .narration-heading { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px; margin-bottom: 7px; } .narration-heading span { font-size: 10px; color: var(--ui-muted); }
    .narration-fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
    label { display: flex; flex-direction: column; gap: 3px; font-size: 11px; }
    select { box-sizing: border-box; width: 100%; min-width: 0; max-width: 100%; min-height: 30px; padding: 5px 7px; border: 1px solid var(--ui-border); border-radius: var(--ui-radius); background: var(--ui-surface); color: var(--ui-text); font: inherit; color-scheme: var(--ui-color-scheme); }
    .dynamic-mode { flex-direction: row; align-items: center; flex-wrap: wrap; margin-top: 8px; } .dynamic-mode input { margin: 0 4px 0 0; } .dynamic-mode span { color: var(--ui-muted); font-size: 10px; }
    .narration-hint { margin: 6px 0 0; font-size: 11px; color: var(--ui-muted); }
    @container (max-width: 380px) { .narration-fields { grid-template-columns: minmax(0, 1fr); } }
</style>
