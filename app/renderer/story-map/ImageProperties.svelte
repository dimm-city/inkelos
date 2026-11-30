<script>
    let { images = {}, background = false, api } = $props();
    let choosing = $state(false), expanded = $state(false);
    const key = $derived(background ? 'background' : 'image');
    async function choose() {
        choosing = true;
        try { await api.chooseImage(key); } finally { choosing = false; }
    }
    function update(event, field) {
        if (!api.images({ [field]: event.currentTarget.value })) event.currentTarget.value = images[field] || '';
    }
</script>
<section class="image-properties" aria-label={background ? 'Story background' : 'Content image'}>
    <details bind:open={expanded}>
    <summary>{background ? 'Story background' : 'Content image'}</summary>
    {#if expanded}
    <div class="image-fields">
    <p class="hint">{background ? 'Used behind the story in templates that support background artwork.' : 'Displayed with this section’s content in supporting templates.'}</p>
    <label>Image path<input aria-label={background ? 'Story background image' : 'Content image path'} value={images[key] || ''} placeholder="media/image.png" onchange={event => update(event, key)} /></label>
    <div class="image-actions">
        <button disabled={choosing} onclick={choose}>{choosing ? 'Choosing…' : 'Choose image…'}</button>
        <button disabled={choosing || (background ? !images[key] : images.image === '')} onclick={() => api.images({ [key]: '' })}>Clear image</button>
    </div>
    {#if !background}
        <label>Alternative text<input aria-label="Image alternative text" value={images.alt || ''} placeholder="Describe what the image shows" onchange={event => update(event, 'alt')} /></label>
        <label>Caption<input aria-label="Image caption" value={images.scene_description || ''} placeholder="Visible scene description" onchange={event => update(event, 'scene_description')} /></label>
    {/if}
    <p class="hint">Saved as Ink tags. Paths are relative to the main story file. External images are copied into the project.</p>
    </div>
    {/if}
    </details>
</section>
<style>
    .image-properties { min-width: 0; align-self: start; }
    summary { min-height: 32px; padding: 6px 0; box-sizing: border-box; cursor: pointer; font-size: 13px; font-weight: 600; }
    .image-fields { display: flex; flex-direction: column; gap: 10px; padding-top: 6px; }
    .hint { margin: 0; color: var(--ui-muted); font-size: 11px; line-height: 1.5; }
    label { display: flex; flex-direction: column; gap: 5px; font-size: 12px; font-weight: 500; }
    .image-actions { display: flex; flex-wrap: wrap; gap: 6px; }
    input, button { box-sizing: border-box; min-width: 0; max-width: 100%; min-height: 32px; padding: 6px 10px; border: 1px solid var(--ui-border); border-radius: var(--ui-radius); background: var(--ui-surface); color: var(--ui-text); font: inherit; line-height: 1.4; color-scheme: var(--ui-color-scheme); }
    input { width: 100%; font-size: 13px; font-weight: 400; }
    button { cursor: pointer; } button:hover { background: var(--ui-hover); }
    button:disabled { opacity: .55; cursor: default; }
</style>
