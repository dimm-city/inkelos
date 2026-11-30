<script>
    import { tick } from 'svelte';
    let { nodes, pending, connection, error, api } = $props();
    let kind = $state('choice'), choice = $state('Continue'), destination = $state(), choiceInput = $state();
    const destinations = $derived(nodes.filter(node => node.data.canTarget));
    const source = $derived(nodes.find(node => node.id === (pending?.sourceId || connection?.source)));
    $effect(() => {
        const target = pending?.targetId;
        const input = pending && !pending.choice && target && kind === 'choice';
        tick().then(() => (input ? choiceInput : destination)?.focus());
    });
</script>
<section class="connection-controls" aria-label="Connection controls">
    <header><div><h3>{pending?.choice ? 'Connect choice' : pending ? 'New connection' : 'Change destination'}</h3><p>From {source?.data.path || source?.data.title}</p>{#if pending?.choice || connection?.choiceId}<p>{pending?.choice?.label || source?.data.routes?.find(route => route.id === connection?.id)?.label}</p>{/if}</div><button class="close" aria-label="Close connection controls" title="Close (Escape)" onclick={() => api.cancelConnection()}>×</button></header>
    {#if pending?.choice}
        <label>Destination<select bind:this={destination} aria-label="Choice destination" value="" onchange={event => api.chooseTarget(event.currentTarget.value)}>
            <option value="" disabled>Choose a knot…</option>
            {#each destinations as node (node.id)}<option value={node.id}>{node.data.path || node.data.title}</option>{/each}
        </select></label>
        <p class="hint">Or click a knot on the diagram.</p>
        {#if error}<p class="error" role="alert">{error}</p>{/if}
    {:else if pending}
        <form onsubmit={event => { event.preventDefault(); api.connect(pending, { kind, text: choice }); }}>
            <div class="fields">
                <label>Destination<select bind:this={destination} aria-label="New connection destination" value={pending.targetId || ''} required onchange={event => api.chooseTarget(event.currentTarget.value)}>
                    <option value="" disabled>Choose a knot…</option>
                    {#each destinations as node (node.id)}<option value={node.id}>{node.data.path || node.data.title}</option>{/each}
                </select></label>
                <label>Type<select aria-label="New connection type" bind:value={kind}><option value="choice">Choice</option><option value="divert">Divert</option></select></label>
            </div>
            {#if kind === 'choice'}<label>Choice text<input bind:this={choiceInput} aria-label="Choice text" bind:value={choice} required /></label>{/if}
            {#if error}<p class="error" role="alert">{error}</p>{/if}
            <div class="actions"><span>Or click a knot on the diagram.</span><button class="primary" type="submit" disabled={!pending.targetId}>Add connection</button></div>
        </form>
    {:else if connection}
        <label>Destination{#key connection.destination}<select bind:this={destination} aria-label="Connection destination" value="current" onchange={event => { if (!api.retarget(connection, event.currentTarget.value)) event.currentTarget.value = 'current'; }}>
            <option value="current" disabled>{connection.destination}</option>
            {#each destinations as node (node.id)}<option value={node.id}>{node.data.path || node.data.title}</option>{/each}
        </select>{/key}</label>
        <p class="hint">Drag the round connector, or click a knot on the diagram.</p>
        {#if error}<p class="error" role="alert">{error}</p>{/if}
    {/if}
</section>
<style>
    .connection-controls { position: absolute; right: 12px; bottom: 12px; z-index: 12; width: 320px; max-width: calc(100% - 24px); max-height: calc(100% - 24px); overflow: auto; box-sizing: border-box; padding: 12px; border: 1px solid var(--ui-border); border-radius: var(--ui-radius); background: var(--ui-surface); color: var(--ui-text); box-shadow: 0 3px 12px #0002; font: 12px/1.5 system-ui, sans-serif; }
    header { display: flex; justify-content: space-between; align-items: start; gap: 8px; margin-bottom: 10px; }
    header > div { min-width: 0; } h3 { margin: 0; font-size: 13px; } p { margin: 0; overflow-wrap: anywhere; }
    header p, .hint, .actions span { color: var(--ui-muted); font-size: 11px; }
    form { display: flex; flex-direction: column; gap: 10px; }
    .fields { display: grid; grid-template-columns: minmax(0, 1.5fr) minmax(0, 1fr); gap: 8px; }
    label { display: flex; flex-direction: column; min-width: 0; gap: 4px; }
    input, select, button { min-width: 0; max-width: 100%; min-height: 30px; box-sizing: border-box; padding: 5px 8px; font: inherit; color: var(--ui-text); background: var(--ui-surface); border: 1px solid var(--ui-border); border-radius: var(--ui-radius); color-scheme: var(--ui-color-scheme); }
    button { cursor: pointer; } button:hover { background: var(--ui-hover); } button:disabled { cursor: default; opacity: .55; }
    .close { flex: 0 0 28px; padding: 0; font-size: 18px; border-color: transparent; }
    .actions { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; }
    .primary { background: var(--ui-focus); border-color: var(--ui-focus); color: var(--ui-surface); font-weight: 600; }
    .hint { margin-top: 8px; } .error { color: var(--ui-error); }
    @container (max-width: 380px) { .fields { grid-template-columns: minmax(0, 1fr); } }
</style>
