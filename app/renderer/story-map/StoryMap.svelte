<script>
    import { SvelteFlow, SvelteFlowProvider, Controls, Background, MarkerType } from '@xyflow/svelte';
    import StoryNode from './StoryNode.svelte';
    import StoryEdge from './StoryEdge.svelte';
    import TextContentEditor from './TextContentEditor.svelte';
    import MapControls from './MapControls.svelte';
    import ConnectionControls from './ConnectionControls.svelte';
    import ContextMenu from './ContextMenu.svelte';
    import ImageProperties from './ImageProperties.svelte';
    import NarrationControls from './NarrationControls.svelte';
    let { model, api } = $props();
    let nodes = $state.raw([]), edges = $state.raw([]);
    let name = $state(''), creating = $state(false), menu = $state(null);
    let menuTarget;
    function closeMenu(restore = true) { menu = null; if (restore && menuTarget?.isConnected) menuTarget.focus({ preventScroll: true }); }
    function contextMenu(event) {
        event.preventDefault(); event.stopPropagation();
        const target = event.target;
        const items = api.contextActions({ nodeId: target.closest('.svelte-flow__node')?.dataset.id, routeId: target.closest('[data-route-id]')?.dataset.routeId, functionId: target.closest('[data-function-id]')?.dataset.functionId, edgeId: target.closest('[data-edge-id]')?.dataset.edgeId || target.closest('.svelte-flow__edge')?.dataset.id });
        if (!items.length) { closeMenu(false); return; }
        menuTarget = target.closest('button,[tabindex]');
        const bounds = menuTarget?.getBoundingClientRect();
        menu = { x: event.clientX || bounds?.left || 8, y: event.clientY || bounds?.bottom || 8, items };
    }
    const nodeTypes = { story: StoryNode };
    const edgeTypes = { story: StoryEdge };
    let menuDocuments = [];
    $effect(() => {
        const documents = $model.documents || [];
        if (documents.length !== menuDocuments.length || documents.some((doc, index) => doc !== menuDocuments[index])) menu = null;
        menuDocuments = documents;
    });
    $effect(() => { nodes = $model.nodes; edges = $model.edges.map(edge => ({ ...edge, markerEnd: { type: MarkerType.ArrowClosed } })); });
</script>
<SvelteFlowProvider>
    <div class="map-canvas" role="region" aria-label="Story diagram" inert={$model.editing} oncontextmenu={contextMenu}>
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
            onnodeclick={({ node }) => api.activate(node.id)}
            onpaneclick={() => api.clearSelection()} clickConnect={false} zoomOnDoubleClick={false}
            onedgeclick={({ edge }) => api.inspect(edge.id)}
            onnodedragstop={() => api.layout(nodes)}
            onconnectstart={(event, handle) => api.startRoute(handle.nodeId, handle.handleId && handle.handleId !== 'new' ? decodeURIComponent(handle.handleId) : 'new')}
            onconnectend={(event, state) => {
                const point = 'changedTouches' in event ? event.changedTouches[0] : event;
                const target = point && document.elementFromPoint(point.clientX, point.clientY)?.closest('.svelte-flow__node')?.getAttribute('data-id');
                api.endRoute(state.isValid ? null : target);
            }}
            onreconnectstart={(event, edge) => api.startReconnect(edge.data.connection)}
            onbeforeconnect={connection => { if (connection.sourceHandle && connection.sourceHandle !== 'new') api.route(decodeURIComponent(connection.sourceHandle), connection.target); else api.beginConnection(connection.source, connection.target); return null; }}
            onbeforereconnect={(next, previous) => { api.retarget(previous.data.connection, next.target); return null; }}
            defaultEdgeOptions={{ interactionWidth: 24 }}>
            <Background gap={24} color="var(--ui-border)" />
            <Controls showInteractive={false} />

        </SvelteFlow>
        {#if !$model.editing && ($model.pending || $model.connection)}<ConnectionControls {nodes} pending={$model.pending} connection={$model.connection} error={$model.error} {api} />{/if}
        {#if $model.error && !$model.editing && !$model.pending && !$model.connection}<p class="canvas-error" role="alert">{$model.error}</p>{/if}
        </div>
        {#if menu}<ContextMenu {...menu} close={closeMenu} />{/if}
        <p class="map-help">Drag a choice’s connector to route it. Click a connector to choose a destination. Right-click cards and choices for actions.</p>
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
                    <label class="field">Name<input aria-label="Section name" value={$model.selected.title} readonly={!['Knot','Stitch'].includes($model.selected.kind)} onchange={event => { if (!api.rename(event.currentTarget.value)) event.currentTarget.value = $model.selected.title; }} /></label>
                    {#if $model.selected.parameters}<label class="field">Parameters<input readonly value={$model.selected.parameters} /></label>{/if}
                    <dl class="source-details"><dt>File</dt><dd title={$model.selected.filename}>{$model.selected.filename}</dd><dt>Path</dt><dd title={$model.selected.path || 'Story entry'}>{$model.selected.path || 'Story entry'}</dd></dl>
                </section>
                {#if $model.selected.kind !== 'Function'}
                    {#if ['Knot','Stitch'].includes($model.selected.kind)}<NarrationControls node={$model.selected} {api} />{/if}
                    {#if $model.selected.kind === 'Story entry'}<button onclick={api.showStorySettings}>Story settings…</button>{/if}
                    <ImageProperties images={$model.selected.images} {api} />
                    <section class="property-group connections" aria-label="Connections">
                        <div class="group-heading"><h3>Connections</h3>{#if $model.selected.kind !== 'Function'}<button onclick={() => api.beginConnection($model.selected.id)}>Connect…</button>{/if}</div>
                        {#if $model.selected.connections.length}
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
                    <span class="content-note" title="Voice assignments are stored in Ink. Generate audio separately after changing text or voices.">Audio generated separately</span>
                    {#if $model.selected.textBlocks.length > 1}<label class="block-picker">Content block<select aria-label="Text block" value={$model.text.from} onchange={event => api.selectText(Number(event.currentTarget.value))}>
                        {#each $model.selected.textBlocks as block, index (block.from)}<option value={block.from}>{index + 1}: {block.text.slice(0, 45)}</option>{/each}
                    </select></label>{/if}
                </div>
                {#if $model.selected?.kind !== 'Function'}<NarrationControls node={$model.selected} block={$model.text} caret={$model.caret || 0} {api} />{/if}
                {#key $model.textKey}<TextContentEditor block={$model.text} {api} />{/key}
            </section>
        {/if}
    </div>
</section>
<style>
    :global(#story-map-workspace) { position: absolute; inset: 0; display: block; background: var(--ui-surface); color: var(--ui-text); font: 12px system-ui, sans-serif; z-index: 3; container-type: inline-size; }
    :global(#story-map-workspace[hidden]) { display: none; }
    .map-canvas { width: 100%; height: 100%; display: flex; flex-direction: column; position: relative; min-width: 0; min-height: 0; --xy-background-color: var(--ui-raised); --xy-edge-stroke: var(--ui-muted); --xy-edge-stroke-selected: var(--ui-focus); --xy-edge-label-background-color: var(--ui-surface); --xy-edge-label-color: var(--ui-text); --xy-controls-button-background-color: var(--ui-surface); --xy-controls-button-color: var(--ui-text); --xy-controls-button-border-color: var(--ui-border); }
    .flow-region { position: relative; flex: 1; min-height: 0; }
    .canvas-error { position: absolute; top: 12px; left: 12px; right: 12px; margin: 0; padding: 10px; background: var(--ui-surface); border-left: 3px solid var(--ui-error); color: var(--ui-error); overflow-wrap: anywhere; }
    .map-tools, .new-knot { flex: 0 0 auto; display: flex; gap: 6px; padding: 7px; background: var(--ui-surface); border: 1px solid var(--ui-border); border-radius: var(--ui-radius); flex-wrap: wrap; max-width: 100%; }
    .new-knot { margin-top: 6px; }
    .map-help { flex: 0 0 auto; margin: 0; padding: 6px 8px; background: var(--ui-surface); color: var(--ui-muted); pointer-events: none; font-size: 11px; }
    button, input, select { box-sizing: border-box; min-width: 0; max-width: 100%; min-height: 32px; padding: 6px 10px; border: 1px solid var(--ui-border); border-radius: var(--ui-radius); background: var(--ui-surface); color: var(--ui-text); font: inherit; line-height: 1.4; color-scheme: var(--ui-color-scheme); }
    button { cursor: pointer; } button:hover { background: var(--ui-hover); }
    input[readonly] { background: var(--ui-raised); color: var(--ui-muted); }
    .map-inspector { position: absolute; inset: 0; z-index: 6; display: flex; flex-direction: column; min-width: 0; min-height: 0; background: var(--ui-raised); color: var(--ui-text); font: 13px/1.5 system-ui, sans-serif; }
    .map-inspector[hidden] { display: none; }
    .inspector-header { flex: 0 0 auto; display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 10px 16px; background: var(--ui-surface); border-bottom: 1px solid var(--ui-border); }
    .selection-heading { min-width: 0; }
    .section-kind { margin: 0 0 2px; color: var(--ui-muted); font-size: 11px; }
    h2 { margin: 0; font-size: 17px; line-height: 1.3; font-weight: 600; overflow-wrap: anywhere; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
    h3 { margin: 0; font-size: 13px; line-height: 1.5; font-weight: 600; }
    .back-to-map { flex: 0 0 auto; display: inline-flex; align-items: center; gap: 6px; }
    .back-to-map span { font-size: 16px; line-height: 1; }
    .inspector-body { flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: auto; }
    .inspector-properties { flex: 0 0 auto; display: flex; flex-direction: column; gap: 0; padding: 4px 16px 12px; }
    .property-group { min-width: 0; display: flex; flex-direction: column; gap: 6px; padding: 10px 0; }
    .property-group:first-child { border-bottom: 1px solid var(--ui-border); }
    .group-heading { display: flex; min-height: 30px; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; }
    .field { display: grid; grid-template-columns: 76px minmax(0, 1fr); align-items: center; gap: 8px; min-width: 0; font-size: 11px; font-weight: 500; }
    .connections .field { grid-template-columns: 130px minmax(0, 1fr); }
    .field input, .field select { width: 100%; font-size: 13px; font-weight: 400; }
    .empty-connections { margin: 0; color: var(--ui-muted); font-size: 12px; }
    .source-details { display: grid; grid-template-columns: 76px minmax(0, 1fr); gap: 2px 8px; margin: 0; font-size: 10px; color: var(--ui-muted); }
    .source-details dt, .source-details dd { margin: 0; overflow-wrap: anywhere; }
    .source-details dd { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: ui-monospace, SFMono-Regular, Consolas, monospace; }
    .map-error { flex: 0 0 auto; box-sizing: border-box; max-height: 25%; overflow: auto; margin: 0; padding: 10px 12px; border-left: 3px solid var(--ui-error); color: var(--ui-error); background: var(--ui-surface); overflow-wrap: anywhere; }
    .content-section { flex: 1 0 280px; min-height: 280px; display: flex; flex-direction: column; margin: 0 16px 16px; border: 1px solid var(--ui-border); border-radius: var(--ui-radius); background: var(--ui-surface); overflow: hidden; }
    .content-section:focus-within { border-color: var(--ui-focus); box-shadow: 0 0 0 1px var(--ui-focus); }
    .content-heading { flex: 0 0 auto; display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; padding: 9px 12px; border-bottom: 1px solid var(--ui-border); }
    .content-note { margin-left: auto; color: var(--ui-muted); font-size: 10px; }
    .block-picker { min-width: 0; display: flex; align-items: center; flex-wrap: wrap; gap: 6px; color: var(--ui-muted); font-size: 11px; }
    .block-picker select { max-width: 240px; flex: 1; }
    :global(#story-map-workspace:focus-visible) { outline: 2px solid var(--ui-focus); outline-offset: -2px; }
    :global(#story-map-workspace :focus-visible) { outline: 2px solid var(--ui-focus); outline-offset: 2px; }
    @container (max-width: 380px) {
        .inspector-header { padding: 12px; gap: 10px; align-items: start; }
        .inspector-properties { padding: 4px 12px 10px; }
        .field, .connections .field { grid-template-columns: minmax(0, 1fr); gap: 3px; }
        .content-section { margin: 0 12px 12px; min-height: 340px; flex-basis: 340px; }
        .back-to-map { padding: 6px; font-size: 11px; }
        .content-heading { padding: 10px 12px; }
    }
</style>
