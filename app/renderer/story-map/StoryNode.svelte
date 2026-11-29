<script>
    import { Handle, Position } from '@xyflow/svelte';
    let { data } = $props();
</script>
<article class:unresolved={data.kind === 'Unresolved target'} class:virtual={data.virtual}>
    <Handle type="target" position={Position.Top} isConnectable={!data.virtual || data.kind === 'Ending'} />
    <header class="story-node-header"><span>{data.kind}</span><strong>{data.title}</strong></header>
    {#if data.path}<p class="path">{data.path}</p>{/if}
    {#if data.excerpt}<p class="excerpt nodrag">{data.excerpt}</p>{/if}
    {#if data.filename}<footer>{data.filename}</footer>{/if}
    {#if !data.virtual && data.kind !== 'Function'}
        <Handle type="source" position={Position.Bottom} aria-label="Create connection" />
    {/if}
</article>
<style>
    article { width: 236px; background: var(--ui-surface); color: var(--ui-text); border: 1px solid var(--ui-border); border-radius: 7px; box-shadow: 0 2px 5px #0001; font: 13px/1.4 system-ui, sans-serif; }
    header { cursor: grab; padding: 10px 12px 5px; display: flex; flex-direction: column; gap: 3px; }
    header span { color: var(--ui-muted); font-size: 10px; text-transform: uppercase; letter-spacing: .05em; }
    strong { font-size: 15px; overflow-wrap: anywhere; }
    p { margin: 0 12px 8px; }
    .path { font: 11px monospace; color: var(--ui-muted); overflow-wrap: anywhere; }
    .excerpt { white-space: pre-wrap; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; max-height: 57px; }
    footer { padding: 7px 12px; border-top: 1px solid var(--ui-border); color: var(--ui-muted); font-size: 10px; overflow-wrap: anywhere; }
    .unresolved { border-color: var(--ui-error); }
    .virtual { width: 170px; border-style: dashed; }
    :global(.svelte-flow__node.selected) article { outline: 2px solid var(--ui-focus); outline-offset: 2px; }
    :global(.svelte-flow__handle) { width: 12px; height: 12px; border: 2px solid var(--ui-surface); background: var(--ui-focus); }
</style>
