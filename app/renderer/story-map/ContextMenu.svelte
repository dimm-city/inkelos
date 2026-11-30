<script>
    import { tick } from 'svelte';
    let { x, y, items, close } = $props();
    let element = $state(), left = $state(0), top = $state(0);
    $effect(() => {
        const point = { x, y };
        tick().then(() => {
            if (!element) return;
            const bounds = element.getBoundingClientRect();
            left = Math.max(8, Math.min(point.x, innerWidth - bounds.width - 8));
            top = Math.max(8, Math.min(point.y, innerHeight - bounds.height - 8));
            element.querySelector('button:not(:disabled)')?.focus();
        });
    });
    function keydown(event) {
        const buttons = [...element.querySelectorAll('button:not(:disabled)')];
        const index = buttons.indexOf(document.activeElement);
        if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
            event.preventDefault(); event.stopPropagation();
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
            buttons[next]?.focus();
        } else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
        else if (event.key === 'Tab') close();
    }
</script>
<svelte:window onpointerdown={event => { if (element && !element.contains(event.target)) close(false); }} onblur={() => close(false)} />
<div bind:this={element} class="context-menu nopan nodrag" role="menu" aria-label="Story map actions" tabindex="-1" style:left={left + 'px'} style:top={top + 'px'} onkeydown={keydown} oncontextmenu={event => {event.preventDefault();event.stopPropagation();}}>
    {#each items as item}<button role={item.checked === undefined ? 'menuitem' : 'menuitemradio'} aria-checked={item.checked} disabled={item.disabled} onclick={() => { close(false); item.run(); }}><span class="check" aria-hidden="true">{item.checked ? '✓' : ''}</span>{item.label}</button>{/each}
</div>
<style>
    .context-menu { position: fixed; z-index: 100; min-width: 210px; max-width: calc(100vw - 16px); padding: 4px; border: 1px solid var(--ui-border); border-radius: var(--ui-radius); background: var(--ui-surface); color: var(--ui-text); box-shadow: 0 4px 18px #0003; font: 12px/1.5 system-ui; }
    button { display: flex; align-items: center; gap: 8px; width: 100%; min-height: 32px; padding: 6px 10px; border: 0; border-radius: var(--ui-radius); background: transparent; color: inherit; font: inherit; text-align: left; cursor: pointer; }
    button:hover, button:focus-visible { background: var(--ui-hover); outline: 2px solid var(--ui-focus); outline-offset: -2px; }
    button:disabled { opacity: .5; cursor: default; }
    .check { flex: 0 0 12px; }
</style>
