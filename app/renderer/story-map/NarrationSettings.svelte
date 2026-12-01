<script>
    import { onMount } from 'svelte';
    let { api } = $props();
    let endpoint = $state(''), model = $state(''), key = $state(''), hasKey = $state(false), rememberKey = $state(true);
    let providerExpanded = $state(true);
    let policy = $state('ask'), busy = $state(false), loading = $state(true), message = $state(''), error = $state('');
    onMount(() => {
        let active = true;
        const stop = api.narrationSubscribe(state => { busy = !!state.busy; message = state.message || ''; error = state.error ? message : ''; });
        api.narrationSettings().then(state => {
            if (!active) return;
            endpoint = state.provider.endpoint; model = state.provider.model; hasKey = state.provider.hasKey; rememberKey = state.provider.rememberKey;
            providerExpanded = !state.provider.endpoint; policy = state.policy; busy = !!state.busy; message = state.message || ''; loading = false;
        }).catch(failure => { if (active) { error = failure.message; loading = false; } });
        return () => { active = false; stop(); };
    });
    async function run(action) {
        busy = true; error = '';
        try { await action(); }
        catch (failure) { error = failure.message; }
        finally { busy = false; }
    }
    function saveProvider(event) {
        event.preventDefault();
        return run(async () => {
            const saved = await api.saveNarrationProvider({ endpoint, model, key, rememberKey });
            hasKey = saved.hasKey; key = ''; message = 'Speech connection saved on this computer.';
        });
    }
</script>
<section class="narration-settings settings-group" aria-labelledby="narration-generation-heading">
    <header><h2 id="narration-generation-heading">Narration audio</h2><span>Whole story</span></header>
    <div class="body">
        <label class="policy"><span><strong>When the story is saved</strong><small>Only missing or changed recordings need updating.</small></span>
            <select aria-label="Narration update policy" value={policy} disabled={busy || loading} onchange={event => { const select = event.currentTarget, next = select.value; run(async () => { try { await api.setNarrationPolicy(next); policy = next; } catch (failure) { select.value = policy; throw failure; } }); }}>
                <option value="manual">Record manually</option><option value="ask">Ask before recording</option><option value="automatic">Record automatically</option>
            </select>
        </label>
        <div class="record"><button class="primary" disabled={busy || loading} onclick={() => run(api.generateNarration)}>{busy ? 'Working…' : 'Generate / update audio'}</button><p>Uses the character and voice assignments above. Saves the story before recording.</p></div>
        <p class="status" role="status">{message}</p>
        {#if error}<p class="error" role="alert">{error}</p>{/if}
        <details bind:open={providerExpanded}>
            <summary>Speech provider <span>This computer · All projects</span></summary>
            <p class="hint">Connect an OpenAI-compatible speech endpoint that returns WAV audio. This connection is stored in your local app preferences.</p>
            <form onsubmit={saveProvider}>
                <fieldset disabled={busy || loading}>
                    <label>Speech endpoint<input type="url" aria-label="Speech endpoint" bind:value={endpoint} placeholder="https://your-server/v1/audio/speech" required /></label>
                    <div class="credentials"><label>Model<input aria-label="Speech model" bind:value={model} placeholder="Your speech model" required /></label><label>API key{hasKey ? (rememberKey ? ' · Saved' : ' · Session only') : ' · Optional'}<input type="password" aria-label="Speech API key" bind:value={key} autocomplete="off" placeholder={hasKey ? 'Leave blank to keep saved key' : 'Required by some providers'} /></label></div>
                    <label class="remember"><input type="checkbox" bind:checked={rememberKey} />Remember API key securely on this computer</label>
                    <small>Uncheck to keep the key for this app session only. Connection details never go into Ink or exported games.</small>
                    <div class="connection-actions"><button type="submit">Save connection</button>{#if hasKey}<button type="button" onclick={() => run(async () => { const saved = await api.saveNarrationProvider({ endpoint, model, key: '', rememberKey, clearKey: true }); hasKey = saved.hasKey; key = ''; message = 'API key removed from this computer.'; })}>Remove API key</button>{/if}</div>
                </fieldset>
            </form>
        </details>
        <p class="hint">Paragraphs marked <strong>Generate during playback</strong> retain their voice tags for a future player. They are not recorded here.</p>
    </div>
</section>
<style>
    .narration-settings { margin-bottom: 24px; border: 1px solid var(--ui-border); border-radius: 8px; background: var(--ui-surface); overflow: hidden; }
    header { display: flex; justify-content: space-between; align-items: center; gap: 8px; padding: 12px 16px; background: var(--ui-raised); }
    h2 { margin: 0; font-size: 13px; } header span, small, .hint, .record p, summary span { color: var(--ui-muted); font-size: 11px; font-weight: 400; }
    .body { padding: 16px; } .policy { display: grid; grid-template-columns: minmax(0,1fr) minmax(150px,42%); align-items: center; gap: 12px; }
    label { display: flex; flex-direction: column; gap: 5px; min-width: 0; font-size: 12px; } small { display: block; line-height: 1.5; }
    .record { display: flex; align-items: center; gap: 12px; margin-top: 16px; } .record p { margin: 0; flex: 1; }
    button, input, select { box-sizing: border-box; width: 100%; min-width: 0; min-height: 30px; padding: 6px 9px; border: 1px solid var(--ui-border); border-radius: var(--ui-radius); background: var(--ui-surface); color: var(--ui-text); font: inherit; color-scheme: var(--ui-color-scheme); }
    button { width: auto; cursor: pointer; font-size: 11px; } .primary { font-weight: 600; flex-shrink: 0; } button:disabled { opacity: .5; cursor: default; }
    details { border-top: 1px solid var(--ui-border); margin-top: 14px; padding-top: 12px; } summary { cursor: pointer; font-size: 12px; } summary span { display: block; margin: 3px 0 0 14px; }
    .hint { line-height: 1.6; margin: 10px 0 0; } fieldset { padding: 0; margin: 12px 0 0; border: 0; display: grid; gap: 10px; min-width: 0; }
    .connection-actions { display: flex; flex-wrap: wrap; gap: 8px; }
    .credentials { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; } .remember { flex-direction: row; align-items: center; font-size: 11px; } .remember input { width: auto; min-height: auto; }
    .status { margin: 10px 0 0; color: var(--ui-muted); font-size: 11px; } .status:empty { display: none; } .error { padding: 8px 10px; border-left: 3px solid var(--ui-error); color: var(--ui-error); font-size: 12px; overflow-wrap: anywhere; }
    @container (max-width: 420px) { .policy, .credentials { grid-template-columns: 1fr; } .record { align-items: start; flex-direction: column; } }
</style>
