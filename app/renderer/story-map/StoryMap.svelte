<script>
    import { SvelteFlow, SvelteFlowProvider, Controls, Background, MarkerType } from '@xyflow/svelte';
    import StoryNode from './StoryNode.svelte';
    import StoryEdge from './StoryEdge.svelte';
    import TextContentEditor from './TextContentEditor.svelte';
    import MapControls from './MapControls.svelte';
    let { model, api } = $props();
    let nodes = $state.raw([]), edges = $state.raw([]);
    let name = $state(''), creating = $state(false), choice = $state('Continue'), kind = $state('choice');
    const nodeTypes = { story: StoryNode };
    const edgeTypes = { story: StoryEdge };
    const destinations = $derived($model.nodes.filter(node => !['Function', 'Story entry', 'File content', 'Dynamic target', 'Unresolved target'].includes(node.data.kind)));
    $effect(() => { nodes = $model.nodes; edges = $model.edges.map(edge => ({ ...edge, markerEnd: { type: MarkerType.ArrowClosed } })); });
</script>
<SvelteFlowProvider>
    <div class="map-canvas">
            <div class="map-tools">
                <MapControls {nodes} {api} />
                <button onclick={() => creating = !creating} aria-expanded={creating}>New knot</button>
            </div>
            {#if creating}<form class="new-knot" onsubmit={event => { event.preventDefault(); if (api.addKnot(name)) { name = ''; creating = false; } }}>
                <label>New knot name<input bind:value={name} required placeholder="new_scene" /></label><button type="submit">Create knot</button>
            </form>{/if}
        <div class="flow-region">
        <SvelteFlow bind:nodes bind:edges {nodeTypes} {edgeTypes} fitView minZoom={0.2} maxZoom={1.8}
            deleteKey={null} nodesConnectable={true} selectionOnDrag
            onnodeclick={({ node }) => api.select(node.id)}
            onedgeclick={({ edge }) => api.inspect(edge.id)}
            onnodedragstop={() => api.layout(nodes)}
            onbeforeconnect={connection => { api.beginConnection(connection.source, connection.target); return null; }}
            onreconnect={(edge, connection) => api.retarget(edge.data.connection, connection.target)}
            defaultEdgeOptions={{ interactionWidth: 24 }}>
            <Background gap={24} color="var(--ui-border)" />
            <Controls showInteractive={false} />

        </SvelteFlow>
        </div>
        <p class="map-help">Drag from a card’s bottom dot to add a choice or divert. Select a line to edit its destination.</p>
    </div>
</SvelteFlowProvider>
<section class="map-inspector" aria-label="Story map inspector" hidden={!$model.editing} inert={!$model.editing}>
    <div class="inspector-properties">
        <button class="close-editor" onclick={() => api.closeEditor()}>Back to map</button>
        {#if $model.selected}
            <h2>Properties</h2>
            <label>Name<input aria-label="Section name" value={$model.selected.title} readonly={!['Knot','Stitch'].includes($model.selected.kind)} onchange={event => { if (!api.rename(event.currentTarget.value)) event.currentTarget.value = $model.selected.title; }} /></label>
            <dl><dt>Type</dt><dd>{$model.selected.kind}</dd><dt>Path</dt><dd>{$model.selected.path || 'Story entry'}</dd><dt>File</dt><dd>{$model.selected.filename}</dd></dl>
            {#if $model.selected.parameters}<label>Parameters<input readonly value={$model.selected.parameters} /></label>{/if}
            {#if !$model.connection && $model.selected.connections.length}<label>Connections<select aria-label="Section connection" value="" onchange={event => api.inspect(event.currentTarget.value)}>
                <option value="" disabled>Choose a connection</option>
                {#each $model.selected.connections as edge (edge.id)}<option value={edge.id}>{edge.kind}: {edge.destination} · line {edge.row + 1}</option>{/each}
            </select></label>{/if}
            {#if $model.selected.kind !== 'Function'}<button class="connect-button" onclick={() => api.beginConnection($model.selected.id)}>Connect…</button>{/if}
        {:else}<h2>Story map</h2><p>Select a knot or stitch to edit its source.</p>{/if}
        {#if $model.connection}
            <label class="connection-destination">{$model.connection.kind} destination
                {#key $model.connection.destination}<select aria-label="Connection destination" value="current" onchange={event => api.retarget($model.connection, event.currentTarget.value)}>
                    <option value="current" disabled>{$model.connection.destination}</option>
                    {#each destinations as node (node.id)}<option value={node.id}>{node.data.path || node.data.title}</option>{/each}
                </select>{/key}
            </label>
            <p class="statement">{$model.connection.statement}</p>
        {/if}
        {#if $model.pending}
            <form class="connection-form" onsubmit={event => { event.preventDefault(); api.connect($model.pending, { kind, text: choice }); }}>
                <h3>New connection</h3>
                <label>Destination<select aria-label="New connection destination" value={$model.pending.targetId || ''} required onchange={event => api.beginConnection($model.pending.sourceId, event.currentTarget.value)}>
                    <option value="" disabled>Choose a destination</option>
                    {#each destinations as node (node.id)}<option value={node.id}>{node.data.path || node.data.title}</option>{/each}
                </select></label>
                <label>Type<select aria-label="New connection type" bind:value={kind}><option value="choice">Choice</option><option value="divert">Divert</option></select></label>
                {#if kind === 'choice'}<label>Choice text<input aria-label="Choice text" bind:value={choice} required /></label>{/if}
                <div><button type="submit">Add connection</button><button type="button" onclick={() => api.cancelConnection()}>Cancel</button></div>
            </form>
        {/if}
        {#if $model.error}<p class="map-error" role="alert">{$model.error}</p>{/if}
    </div>
    {#if $model.text}
        <div class="content-heading"><label>Text content
            {#if $model.selected.textBlocks.length > 1}<select aria-label="Text block" value={$model.text.from} onchange={event => api.selectText(Number(event.currentTarget.value))}>
                {#each $model.selected.textBlocks as block, index (block.from)}<option value={block.from}>Paragraph {index + 1}: {block.text.slice(0, 45)}</option>{/each}
            </select>{/if}
        </label></div>
        {#key $model.textKey}<TextContentEditor block={$model.text} {api} />{/key}
    {/if}
</section>
<style>
    :global(#story-map-workspace) { position: absolute; inset: 0; display: block; background: var(--ui-surface); color: var(--ui-text); font: 12px system-ui, sans-serif; z-index: 3; }
    :global(#story-map-workspace[hidden]) { display: none; }
    .map-canvas { width: 100%; height: 100%; display: flex; flex-direction: column; position: relative; min-width: 0; min-height: 0; --xy-background-color: var(--ui-raised); --xy-edge-stroke: var(--ui-muted); --xy-edge-stroke-selected: var(--ui-focus); --xy-edge-label-background-color: var(--ui-surface); --xy-edge-label-color: var(--ui-text); --xy-controls-button-background-color: var(--ui-surface); --xy-controls-button-color: var(--ui-text); --xy-controls-button-border-color: var(--ui-border); }
    .map-inspector { position: absolute; inset: 8px; z-index: 6; background: var(--ui-surface); box-shadow: 0 4px 18px #0003; border: 1px solid var(--ui-border); border-radius: 6px; display: flex; flex-direction: column; min-width: 0; min-height: 0; border-left: 1px solid var(--ui-border); }
    .inspector-properties { padding: 12px 16px; border-bottom: 1px solid var(--ui-border); max-height: 45%; overflow: auto; }
    h2 { margin: 2px 0 5px; font-size: 17px; overflow-wrap: anywhere; }
    h3 { font-size: 13px; margin: 8px 0; }
    p { margin: 0; color: var(--ui-muted); overflow-wrap: anywhere; }
    .content-heading { padding: 10px 16px; border-bottom: 1px solid var(--ui-border); font-weight: 600; }
    .inspector-properties > label { margin-top: 8px; }
    .inspector-properties dl { display: grid; grid-template-columns: 45px 1fr; gap: 4px 10px; margin: 10px 0; }
    dt { color: var(--ui-muted); } dd { margin: 0; overflow-wrap: anywhere; }
    .map-inspector[hidden] { display: none; }
    .close-editor { float: right; margin-left: 8px; }
    .flow-region { flex: 1; min-height: 0; }
    .map-tools, .new-knot { flex: 0 0 auto; display: flex; gap: 6px; padding: 7px; background: var(--ui-surface); border: 1px solid var(--ui-border); border-radius: 5px; flex-wrap: wrap; max-width: 100%; }
    .new-knot { margin-top: 6px; }
    button, input, select { background: var(--ui-surface); color: var(--ui-text); border: 1px solid var(--ui-border); border-radius: 4px; min-height: 30px; font: inherit; padding: 4px 8px; }
    button { cursor: pointer; } button:hover { background: var(--ui-hover); }
    label { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
    input { min-width: 0; max-width: 100%; }
    .connection-destination, .connection-form { margin-top: 12px; }
    .connect-button { margin-top: 8px; }
    .connection-destination select { max-width: 100%; }
    .connection-form label, .connection-form div { margin: 8px 0; }
    .connection-form div { display: flex; gap: 6px; }
    .statement { font: 11px monospace; margin-top: 8px; }
    .map-error { color: var(--ui-error); margin-top: 8px; }
    .map-help { flex: 0 0 auto; margin: 0; padding: 6px 8px; background: var(--ui-surface); pointer-events: none; font-size: 11px; border-radius: 4px; }
    :global(#story-map-workspace :focus-visible) { outline: 2px solid var(--ui-focus); outline-offset: 2px; }
</style>
