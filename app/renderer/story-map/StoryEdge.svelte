<script>
    import { BaseEdge, EdgeLabel, EdgeReconnectAnchor, getBezierPath } from '@xyflow/svelte';
    let { id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, markerEnd, style, selected, data, label } = $props();
    const path = $derived(getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition }));
</script>
<BaseEdge {id} path={path[0]} {markerEnd} {style} interactionWidth={24} />
<EdgeLabel x={path[1]} y={path[2]}>
    <button data-edge-id={id} class="nodrag nopan" aria-label={'Edit connection to ' + data.connection.destination} onclick={() => data.inspect(id)}>{label}</button>
</EdgeLabel>
{#if selected}
    <EdgeReconnectAnchor type="target" position={{ x: targetX + 18, y: targetY - 16 }} aria-label="Drag to change destination" title="Drag to change destination">
        <span class="reconnect">↪</span>
    </EdgeReconnectAnchor>
{/if}
<style>
    button { border: 0; padding: 3px 5px; border-radius: 3px; background: var(--ui-surface); color: var(--ui-text); font: 11px system-ui, sans-serif; cursor: pointer; }
    button:hover { background: var(--ui-selected); }
    .reconnect { display: grid; place-content: center; width: 25px; height: 25px; border-radius: 50%; background: var(--ui-selected); border: 1px solid var(--ui-focus); color: var(--ui-text); cursor: grab; }
</style>
