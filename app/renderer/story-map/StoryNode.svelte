<script>
    import { Handle, Position, useUpdateNodeInternals } from '@xyflow/svelte';
    import { tick } from 'svelte';
    let { id, data } = $props();
    const updateHandles = useUpdateNodeInternals();
    let handleIds;
    $effect(() => {
        const next = data.collapsed + ':' + (data.routes || []).map(route => route.id + ':' + route.side).join('|');
        if (handleIds !== undefined && next !== handleIds) tick().then(() => updateHandles(id));
        handleIds = next;
    });
    function activate(event, action) { event.stopPropagation(); action?.(); }
    function key(event, action) { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); activate(event, action); } }
</script>
<article class:collapsed={data.collapsed} class:functions={data.kind === 'Functions'} class:unresolved={data.kind === 'Unresolved target'} class:virtual={data.virtual}>
    {#if data.kind !== 'Functions'}<Handle type="target" position={Position.Top} isConnectable={data.canTarget} isConnectableStart={false} onclick={event => activate(event, data.activate)} onkeydown={event => key(event, data.activate)} tabindex={data.canTarget ? 0 : -1} aria-label={'Connect to ' + data.title} />{/if}
    <header class="story-node-header"><div><span>{data.kind === 'Functions' ? 'Code' : data.kind === 'Story entry' ? 'Story start' : data.kind === 'File content' ? 'Opening content' : data.kind}</span><strong>{data.title}{data.members ? ' (' + data.members.length + ')' : ''}</strong></div>
        {#if data.canCollapse}<button class="collapse nodrag nopan" aria-label={(data.collapsed ? 'Expand ' : 'Collapse ') + data.title} aria-expanded={!data.collapsed} title={data.collapsed ? 'Expand card' : 'Collapse card'} onclick={event => activate(event, data.toggle)}>{data.collapsed ? '▸' : '▾'}</button>{/if}
    </header>
    {#if data.kind === 'Functions'}
        {#if !data.collapsed}<div class="function-list nodrag nopan">
            {#each data.members as member (member.id)}<div data-function-id={member.id}><button class="function-link" aria-label={'Open function ' + member.title + ' in Source'} onclick={event => activate(event, member.open)}><code>{member.title}{member.parameters}</code><small>{member.filename} · Open in Source ↗</small></button></div>{/each}
        </div>{/if}
    {:else}
    {#if data.collapsed}<p class="collapsed-summary">{data.routes?.length || 0} choice routes</p>{/if}
    {#if !data.collapsed && data.path}<p class="path">{data.path}</p>{/if}
    {#if !data.collapsed && data.excerpt}<p class="excerpt nodrag">{data.excerpt}</p>{/if}
    {#if data.routes?.length}<div class="choice-routes" class:compact={data.collapsed}>
        {#each data.routes as route (route.id)}<div class="choice-route" data-route-id={route.id}>
            <button class="route-label nodrag nopan" disabled={!route.connectable} title={route.label + '\n' + (route.connectable ? 'Choose a destination for this choice' : 'This choice has structured flow. Edit its structure in Source.')} onclick={event => activate(event, route.connect)}>
                <span>{route.label}</span><small>{route.destination ? '→ ' + route.destination : route.connectable ? 'Continues here' : 'Source flow'}</small>
            </button>
            {#if route.connectable}<Handle id={encodeURIComponent(route.id)} type="source" position={route.side === 'left' ? Position.Left : Position.Right} onclick={event => activate(event, route.connect)} onkeydown={event => key(event, route.connect)} tabindex="0" aria-label={'Route choice: ' + route.label} title="Drag this choice to a knot, or click to select its destination" />{/if}
        </div>{/each}
    </div>{/if}
    {#if !data.collapsed && data.filename}<footer><span>{data.filename}</span><button class="edit nodrag nopan" aria-label={'Edit ' + data.title} onclick={event => activate(event, data.edit)}>Edit</button></footer>{/if}
    {#if !data.virtual && data.kind !== 'Function'}
        <Handle id="new" type="source" position={Position.Bottom} onclick={event => activate(event, data.connect)} onkeydown={event => key(event, data.connect)} tabindex="0" aria-label={'Connect from ' + data.title} title="Add a choice or divert: drag to a knot, or click to select a destination"><span class="add-mark" aria-hidden="true">+</span></Handle>
    {/if}
    {/if}
</article>
<style>
    article { position: relative; width: 236px; background: var(--ui-surface); color: var(--ui-text); border: 1px solid var(--ui-border); border-radius: 7px; box-shadow: 0 2px 5px #0001; font: 13px/1.4 system-ui, sans-serif; }
    header { cursor: grab; padding: 10px 12px 5px; display: flex; justify-content: space-between; align-items: start; gap: 8px; }
    header > div { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
    .collapse { flex: 0 0 24px; min-height: 24px; padding: 0; background: transparent; color: var(--ui-muted); border: 0; border-radius: var(--ui-radius); cursor: pointer; font: 16px system-ui; }
    .collapse:hover { background: var(--ui-hover); color: var(--ui-text); }
    .collapsed-summary { margin: 2px 12px 12px; color: var(--ui-muted); font-size: 11px; }
    .compact { margin-bottom: 10px; }
    .compact .choice-route { height: 20px; border: 0; }
    .compact .route-label { display: none; }
    .functions { width: 276px; }
    .function-list { border-top: 1px solid var(--ui-border); max-height: 360px; overflow: auto; }
    .function-link { display: flex; flex-direction: column; gap: 5px; width: 100%; text-align: left; padding: 12px; border: 0; border-bottom: 1px solid var(--ui-border); background: transparent; color: var(--ui-text); cursor: pointer; }
    .function-link:hover { background: var(--ui-hover); }
    .function-link code { white-space: normal; overflow-wrap: anywhere; }
    .function-link small { color: var(--ui-muted); font: 10px system-ui; }
    header span { color: var(--ui-muted); font-size: 10px; text-transform: uppercase; letter-spacing: .05em; }
    strong { font-size: 15px; overflow-wrap: anywhere; }
    p { margin: 0 12px 8px; }
    .path { font: 11px monospace; color: var(--ui-muted); overflow-wrap: anywhere; }
    .excerpt { white-space: pre-wrap; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; max-height: 57px; }
    footer { display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 7px 12px; border-top: 1px solid var(--ui-border); color: var(--ui-muted); font-size: 10px; overflow-wrap: anywhere; }
    footer span { min-width: 0; overflow-wrap: anywhere; }
    .edit { flex: 0 0 auto; opacity: 0; min-height: 24px; padding: 2px 6px; border: 1px solid var(--ui-border); border-radius: var(--ui-radius); font: inherit; color: var(--ui-text); background: var(--ui-surface); cursor: pointer; }
    article:hover .edit, article:focus-within .edit, :global(.svelte-flow__node.selected) .edit { opacity: 1; }
    .edit:hover { background: var(--ui-hover); }
    .choice-routes { border-top: 1px solid var(--ui-border); }
    .choice-route { position: relative; border-bottom: 1px solid var(--ui-border); }
    .choice-route:last-child { border-bottom: 0; }
    .route-label { display: flex; flex-direction: column; width: 100%; padding: 9px 18px; gap: 4px; text-align: left; border: 0; background: var(--ui-raised); color: var(--ui-text); font: inherit; cursor: pointer; }
    .route-label span { overflow-wrap: anywhere; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
    .add-mark { display: block; color: var(--ui-surface); font: bold 12px/12px system-ui, sans-serif; text-align: center; }
    .route-label small { color: var(--ui-muted); font: 10px ui-monospace, monospace; overflow-wrap: anywhere; }
    .route-label:hover:not(:disabled) { background: var(--ui-hover); }
    .route-label:disabled { cursor: default; }
    .unresolved { border-color: var(--ui-error); }
    .virtual { width: 170px; border-style: dashed; }
    :global(.svelte-flow__node.selected) article { outline: 2px solid var(--ui-focus); outline-offset: 2px; }
    :global(.svelte-flow__handle) { width: 16px; height: 16px; border: 2px solid var(--ui-surface); background: var(--ui-focus); }
</style>
