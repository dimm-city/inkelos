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
    <summary title={background ? 'Artwork behind the story in supporting templates' : 'Artwork displayed with this section in supporting templates'}>{background ? 'Story background' : 'Content image'}<span class="summary-value" title={images[key] || ''}>{images[key]?.split('/').at(-1) || 'None'}</span></summary>
    {#if expanded}
    <div class="image-fields">
    <div class="image-path-row"><label>Image path<input aria-label={background ? 'Story background image' : 'Content image path'} value={images[key] || ''} placeholder="media/image.png" onchange={event => update(event, key)} /></label>
    <div class="image-actions">
        <button disabled={choosing} onclick={choose}>{choosing ? 'Choosing…' : 'Choose image…'}</button>
        <button disabled={choosing || (background ? !images[key] : images.image === '')} onclick={() => api.images({ [key]: '' })}>Clear image</button>
    </div></div>
    {#if !background}
    <div class="image-descriptions">
        <label>Alternative text<input aria-label="Image alternative text" value={images.alt || ''} placeholder="Describe what the image shows" onchange={event => update(event, 'alt')} /></label>
        <label>Caption<input aria-label="Image caption" value={images.scene_description || ''} placeholder="Visible scene description" onchange={event => update(event, 'scene_description')} /></label>
    </div>
    {/if}
    <p class="hint">Relative to the main story; choosing an image copies it into the project.</p>
    </div>
    {/if}
    </details>
</section>
<style>
    .image-properties { min-width: 0; padding: 6px 0; border-bottom: 1px solid var(--ui-border); }
    summary { min-height: 30px; padding: 5px 0; box-sizing: border-box; cursor: pointer; font-size: 12px; font-weight: 600; }
    .summary-value { float: right; max-width: 50%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--ui-muted); font-size: 11px; font-weight: 400; }
    .image-fields { display: flex; flex-direction: column; gap: 8px; padding: 4px 0; }
    .image-path-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: end; gap: 8px; }
    .image-descriptions { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
    .hint { margin: 0; color: var(--ui-muted); font-size: 11px; line-height: 1.5; }
    label { display: flex; flex-direction: column; min-width: 0; gap: 3px; font-size: 11px; font-weight: 500; }
    .image-actions { display: flex; flex-wrap: wrap; gap: 6px; }
    input, button { box-sizing: border-box; min-width: 0; max-width: 100%; min-height: 30px; padding: 5px 8px; border: 1px solid var(--ui-border); border-radius: var(--ui-radius); background: var(--ui-surface); color: var(--ui-text); font: inherit; line-height: 1.4; color-scheme: var(--ui-color-scheme); }
    input { width: 100%; font-size: 12px; font-weight: 400; }
    button { cursor: pointer; } button:hover { background: var(--ui-hover); }
    @container (max-width: 380px) { .image-path-row, .image-descriptions { grid-template-columns: minmax(0, 1fr); } }
    button:disabled { opacity: .55; cursor: default; }
</style>
