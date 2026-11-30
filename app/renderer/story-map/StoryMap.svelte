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
    <div class="map-canvas" inert={$model.editing}>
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
    <header class="inspector-header">
        <div class="selection-heading">
            <p class="section-kind">{$model.selected ? $model.selected.kind + ' properties' : 'Story map'}</p>
            <h2 title={$model.selected?.title || 'Properties'}>{$model.selected?.title || 'Properties'}</h2>
        </div>
        <button class="back-to-map" aria-label="Back to map" onclick={() => api.closeEditor()}><span aria-hidden="true">←</span> Back to map</button>
    </header>
    {#if $model.error}
        <!-- svelte-ignore a11y_no_noninteractive_tabindex (Long error details scroll independently and must be keyboard reachable.) -->
        <p class="map-error" role="alert" tabindex="0">{$model.error}</p>
    {/if}
    <div class="inspector-body">
        <div class="inspector-properties">
            {#if $model.selected}
                <section class="property-group" aria-label="Section properties">
                    <h3>Section</h3>
                    <label class="field">Name<input aria-label="Section name" value={$model.selected.title} readonly={!['Knot','Stitch'].includes($model.selected.kind)} onchange={event => { if (!api.rename(event.currentTarget.value)) event.currentTarget.value = $model.selected.title; }} /></label>
                    {#if $model.selected.parameters}<label class="field">Parameters<input readonly value={$model.selected.parameters} /></label>{/if}
                    <dl class="source-details"><dt>File</dt><dd>{$model.selected.filename}</dd><dt>Path</dt><dd>{$model.selected.path || 'Story entry'}</dd></dl>
                </section>
                {#if $model.selected.kind !== 'Function' || $model.connection}
                    <section class="property-group connections" aria-label="Connections">
                        <div class="group-heading"><h3>Connections</h3>{#if !$model.pending && $model.selected.kind !== 'Function'}<button onclick={() => api.beginConnection($model.selected.id)}>Connect…</button>{/if}</div>
                        {#if $model.pending}
                            <form class="connection-form" onsubmit={event => { event.preventDefault(); api.connect($model.pending, { kind, text: choice }); }}>
                                <p class="form-context">New connection</p>
                                <div class="connection-fields">
                                    <label class="field">Destination<select aria-label="New connection destination" value={$model.pending.targetId || ''} required onchange={event => api.beginConnection($model.pending.sourceId, event.currentTarget.value)}>
                                        <option value="" disabled>Choose a destination</option>
                                        {#each destinations as node (node.id)}<option value={node.id}>{node.data.path || node.data.title}</option>{/each}
                                    </select></label>
                                    <label class="field">Type<select aria-label="New connection type" bind:value={kind}><option value="choice">Choice</option><option value="divert">Divert</option></select></label>
                                </div>
                                {#if kind === 'choice'}<label class="field">Choice text<input aria-label="Choice text" bind:value={choice} required /></label>{/if}
                                <div class="form-actions"><button type="submit" class="primary">Add connection</button><button type="button" onclick={() => api.cancelConnection()}>Cancel</button></div>
                            </form>
                        {:else if $model.connection}
                            <label class="field">{$model.connection.kind} destination
                                {#key $model.connection.destination}<select aria-label="Connection destination" value="current" onchange={event => api.retarget($model.connection, event.currentTarget.value)}>
                                    <option value="current" disabled>{$model.connection.destination}</option>
                                    {#each destinations as node (node.id)}<option value={node.id}>{node.data.path || node.data.title}</option>{/each}
                                </select>{/key}
                            </label>
                            <code class="statement">{$model.connection.statement}</code>
                        {:else if $model.selected.connections.length}
                            <label class="field">Outgoing connection<select aria-label="Section connection" value="" onchange={event => api.inspect(event.currentTarget.value)}>
                                <option value="" disabled>Choose a connection</option>
                                {#each $model.selected.connections as edge (edge.id)}<option value={edge.id}>{edge.kind}: {edge.destination} · line {edge.row + 1}</option>{/each}
                            </select></label>
                        {:else}<p class="empty-connections">No outgoing connections.</p>{/if}
                    </section>
                {/if}
            {:else}<p>Select a knot or stitch to edit its properties.</p>{/if}
        </div>
        {#if $model.text}
            <section class="content-section" aria-label="Text editor">
                <div class="content-heading">
                    <h3>Text content</h3>
                    {#if $model.selected.textBlocks.length > 1}<label class="block-picker">Paragraph<select aria-label="Text block" value={$model.text.from} onchange={event => api.selectText(Number(event.currentTarget.value))}>
                        {#each $model.selected.textBlocks as block, index (block.from)}<option value={block.from}>{index + 1}: {block.text.slice(0, 45)}</option>{/each}
                    </select></label>{/if}
                </div>
                {#key $model.textKey}<TextContentEditor block={$model.text} {api} />{/key}
            </section>
        {/if}
    </div>
</section>
<style>
    :global(#story-map-workspace) { position: absolute; inset: 0; display: block; background: var(--ui-surface); color: var(--ui-text); font: 12px system-ui, sans-serif; z-index: 3; container-type: inline-size; }
    :global(#story-map-workspace[hidden]) { display: none; }
    .map-canvas { width: 100%; height: 100%; display: flex; flex-direction: column; position: relative; min-width: 0; min-height: 0; --xy-background-color: var(--ui-raised); --xy-edge-stroke: var(--ui-muted); --xy-edge-stroke-selected: var(--ui-focus); --xy-edge-label-background-color: var(--ui-surface); --xy-edge-label-color: var(--ui-text); --xy-controls-button-background-color: var(--ui-surface); --xy-controls-button-color: var(--ui-text); --xy-controls-button-border-color: var(--ui-border); }
    .flow-region { flex: 1; min-height: 0; }
    .map-tools, .new-knot { flex: 0 0 auto; display: flex; gap: 6px; padding: 7px; background: var(--ui-surface); border: 1px solid var(--ui-border); border-radius: var(--ui-radius); flex-wrap: wrap; max-width: 100%; }
    .new-knot { margin-top: 6px; }
    .map-help { flex: 0 0 auto; margin: 0; padding: 6px 8px; background: var(--ui-surface); color: var(--ui-muted); pointer-events: none; font-size: 11px; }
    button, input, select { box-sizing: border-box; min-width: 0; max-width: 100%; min-height: 32px; padding: 6px 10px; border: 1px solid var(--ui-border); border-radius: var(--ui-radius); background: var(--ui-surface); color: var(--ui-text); font: inherit; line-height: 1.4; color-scheme: var(--ui-color-scheme); }
    button { cursor: pointer; } button:hover { background: var(--ui-hover); }
    input[readonly] { background: var(--ui-raised); color: var(--ui-muted); }
    button.primary { background: var(--ui-focus); border-color: var(--ui-focus); color: var(--ui-surface); font-weight: 600; }
    button.primary:hover { filter: brightness(0.95); }
    .map-inspector { position: absolute; inset: 0; z-index: 6; display: flex; flex-direction: column; min-width: 0; min-height: 0; background: var(--ui-raised); color: var(--ui-text); font: 13px/1.5 system-ui, sans-serif; }
    .map-inspector[hidden] { display: none; }
    .inspector-header { flex: 0 0 auto; display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 14px 20px; background: var(--ui-surface); border-bottom: 1px solid var(--ui-border); }
    .selection-heading { min-width: 0; }
    .section-kind { margin: 0 0 2px; color: var(--ui-muted); font-size: 11px; }
    h2 { margin: 0; font-size: 19px; line-height: 1.3; font-weight: 600; overflow-wrap: anywhere; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
    h3 { margin: 0; font-size: 13px; line-height: 1.5; font-weight: 600; }
    .back-to-map { flex: 0 0 auto; display: inline-flex; align-items: center; gap: 6px; }
    .back-to-map span { font-size: 16px; line-height: 1; }
    .inspector-body { flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: auto; }
    .inspector-properties { flex: 0 0 auto; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 240px), 1fr)); gap: 20px 28px; padding: 20px; }
    .property-group { min-width: 0; display: flex; flex-direction: column; align-self: start; gap: 12px; }
    .group-heading { display: flex; min-height: 32px; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; }
    .property-group > h3 { display: flex; min-height: 32px; align-items: center; }
    .field { display: flex; flex-direction: column; align-items: stretch; gap: 5px; min-width: 0; font-size: 12px; font-weight: 500; }
    .field input, .field select { width: 100%; font-size: 13px; font-weight: 400; }
    .source-details { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 4px 12px; margin: 0; font-size: 11px; color: var(--ui-muted); }
    .source-details dt, .source-details dd { margin: 0; overflow-wrap: anywhere; }
    .source-details dd { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; }
    .connection-form { display: flex; flex-direction: column; gap: 12px; }
    .connection-fields { display: grid; grid-template-columns: minmax(0, 1.5fr) minmax(0, 1fr); gap: 12px; }
    .form-context, .empty-connections { margin: 0; color: var(--ui-muted); font-size: 12px; }
    .form-actions { display: flex; flex-wrap: wrap; gap: 8px; }
    .statement { display: block; padding: 8px 10px; border-left: 2px solid var(--ui-border); color: var(--ui-muted); font: 11px/1.6 ui-monospace, SFMono-Regular, Consolas, monospace; white-space: pre-wrap; overflow-wrap: anywhere; }
    .map-error { flex: 0 0 auto; box-sizing: border-box; max-height: 25%; overflow: auto; margin: 0; padding: 10px 12px; border-left: 3px solid var(--ui-error); color: var(--ui-error); background: var(--ui-surface); overflow-wrap: anywhere; }
    .content-section { flex: 1 0 180px; min-height: 180px; display: flex; flex-direction: column; margin: 0 20px 20px; border: 1px solid var(--ui-border); border-radius: var(--ui-radius); background: var(--ui-surface); overflow: hidden; }
    .content-section:focus-within { border-color: var(--ui-focus); box-shadow: 0 0 0 1px var(--ui-focus); }
    .content-heading { flex: 0 0 auto; display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; padding: 12px 16px; border-bottom: 1px solid var(--ui-border); }
    .block-picker { min-width: 0; display: flex; align-items: center; flex-wrap: wrap; gap: 6px; color: var(--ui-muted); font-size: 11px; }
    .block-picker select { max-width: 240px; flex: 1; }
    :global(#story-map-workspace :focus-visible) { outline: 2px solid var(--ui-focus); outline-offset: 2px; }
    @container (max-width: 380px) {
        .inspector-header { padding: 12px; gap: 10px; align-items: start; }
        .inspector-properties { padding: 16px 12px; gap: 16px; }
        .content-section { margin: 0 12px 12px; }
        .back-to-map { padding: 6px; font-size: 11px; }
        .connection-fields { grid-template-columns: minmax(0, 1fr); }
        .content-heading { padding: 10px 12px; }
    }
</style>
