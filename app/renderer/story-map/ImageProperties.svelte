<script>
    let { images = {}, background = false, preview = '', api } = $props();
    let choosing = $state(false), expanded = $state(false);
    let failed = $state(false);
    $effect(() => { preview; failed = false; });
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
    {#if background}
        <div class="artwork"><div class="thumbnail">{#if preview && !failed}<img src={preview} alt="Selected story artwork" onerror={() => failed = true} />{:else}<span>{images.background ? 'Image unavailable' : 'No artwork selected'}</span>{/if}</div><div><strong>Cover / background image</strong><p class="hint">Shown behind the story in supporting templates.</p><div class="image-actions"><button disabled={choosing} onclick={choose}>{choosing ? 'Choosing…' : images.background ? 'Replace image…' : 'Choose image…'}</button>{#if images.background}<button disabled={choosing} onclick={() => api.images({ background: '' })}>Remove</button>{/if}</div></div></div>
        {#if images.background}<p class="hint filename">{images.background}</p>{/if}
    {/if}
    <details bind:open={expanded}>
    <summary title={background ? 'Image path relative to the main story' : 'Artwork displayed with this section in supporting templates'}>{background ? 'Edit image path' : 'Content image'}{#if !background}<span class="summary-value" title={images[key] || ''}>{images[key]?.split('/').at(-1) || 'None'}</span>{/if}</summary>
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
    .artwork { display: flex; gap: 16px; align-items: center; } .artwork > div:last-child { min-width: 0; } .artwork .hint { margin: 5px 0 10px; }
    .thumbnail { width: 150px; height: 96px; flex: 0 0 auto; border: 1px dashed var(--ui-border); border-radius: 5px; overflow: hidden; background: var(--ui-raised); display: grid; place-items: center; font-size: 11px; color: var(--ui-muted); }
    .thumbnail img { width: 100%; height: 100%; object-fit: cover; } .filename { margin: 10px 0; overflow-wrap: anywhere; }
    @container (max-width: 420px) { .artwork { flex-direction: column; align-items: start; } }
</style>
