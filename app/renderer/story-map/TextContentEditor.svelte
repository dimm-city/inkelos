<script>
    import { onMount } from 'svelte';
    import { EditorState, Compartment } from '@codemirror/state';
    import { EditorView, keymap, placeholder, gutter, GutterMarker } from '@codemirror/view';
    import { defaultKeymap } from '@codemirror/commands';
    let { block, api } = $props();
    let host, view, current, replacing = false;
    const narrationGutter = new Compartment();
    class VoiceMarker extends GutterMarker {
        constructor(label) { super(); this.label = label; }
        eq(other) { return this.label === other.label; }
        toDOM() { const label = document.createElement('span'); label.className = 'narration-label'; label.textContent = label.title = this.label; return label; }
    }
    function markers() {
        return gutter({ class: 'narration-gutter', lineMarker: (_view, line) => {
            const paragraph = current.paragraphs?.find(p => p.from === line.from);
            return paragraph && (paragraph.own.speaker || paragraph.own.voice) ? new VoiceMarker([paragraph.speaker, paragraph.voice].filter(Boolean).join(' · ')) : null;
        } });
    }
    function replace(text) {
        if (view.state.doc.toString() === text) return;
        replacing = true;
        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text }, selection: { anchor: Math.min(view.state.selection.main.head, text.length) } });
        replacing = false;
    }
    onMount(() => {
        current = block;
        view = new EditorView({ parent: host,
            state: EditorState.create({ doc: block.text, extensions: [EditorView.lineWrapping, placeholder('Write text…'),
                narrationGutter.of(markers()),
                EditorView.contentAttributes.of({ 'aria-label': 'Text content' }),
                keymap.of([{ key: 'Mod-z', run: () => api.history('undo'), shift: () => api.history('redo') }, {key:'Mod-y',run:()=>api.history('redo')}, ...defaultKeymap]) ] }),
            dispatchTransactions(transactions, editor) {
                editor.update(transactions);
                if (replacing) return;
                if (transactions.some(transaction => transaction.docChanged)) {
                    const updated = api.editText(current, editor.state.doc.toString());
                    if (updated) current = updated;
                    else replace(current.text);
                }
                api.textCaret?.(editor.state.selection.main.head);
            }
        });
        return () => view.destroy();
    });
    $effect(() => { if (view) { current = block; replace(block.text); view.dispatch({ effects: narrationGutter.reconfigure(markers()) }); } });
</script>
<div class="text-content-editor" bind:this={host}></div>
<style>
    .text-content-editor { display: flex; flex-direction: column; flex: 1; min-height: 120px; overflow: hidden; color: var(--ui-text); background: var(--ui-surface); font: 14px/1.7 system-ui, sans-serif; }
    .text-content-editor :global(.cm-editor) { flex: 1; min-height: 0; }
    .text-content-editor :global(.cm-content) { padding: 14px 16px; min-height: 100%; box-sizing: border-box; }
    .text-content-editor :global(.cm-scroller) { overflow: auto; font-family: inherit; }
    .text-content-editor :global(.cm-focused), .text-content-editor :global(.cm-content:focus-visible) { outline: none; }
    .text-content-editor :global(.narration-gutter) { background: var(--ui-raised); color: var(--ui-muted); border-right: 1px solid var(--ui-border); }
    .text-content-editor :global(.narration-label) { display: block; max-width: 100px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding: 0 5px; font: 10px/2.38 system-ui, sans-serif; }
</style>
