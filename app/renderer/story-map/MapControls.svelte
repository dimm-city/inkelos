<script>
    import { useSvelteFlow } from '@xyflow/svelte';
    let { nodes, api } = $props();
    const { fitView } = useSvelteFlow();
    let search = $state('');
    function find(event) {
        event.preventDefault();
        const found = nodes.find(node => !node.data.virtual && (node.data.path || node.data.title).toLowerCase().includes(search.toLowerCase()));
        if (found) { api.select(found.id); fitView({ nodes: [{ id: found.id }], maxZoom: 1, duration: 200 }); }
    }
</script>
<form onsubmit={find}><input aria-label="Find knot or stitch" placeholder="Find knot or stitch" bind:value={search} /><button type="submit">Find</button></form>
<button onclick={() => fitView({ duration: 200 })}>Fit</button>
<button onclick={() => { api.arrange(); requestAnimationFrame(() => fitView({ duration: 200 })); }}>Arrange</button>
<style>
    form { display: flex; gap: 4px; min-width: 0; }
    input, button { font: 12px system-ui, sans-serif; color: var(--ui-text); background: var(--ui-surface); border: 1px solid var(--ui-border); border-radius: 4px; padding: 4px 8px; min-height: 30px; }
    input { width: 145px; min-width: 0; } button { cursor: pointer; } button:hover { background: var(--ui-hover); }
</style>
