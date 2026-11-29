<script>
    import { onMount } from 'svelte';
    import { EditorState } from '@codemirror/state';
    import { EditorView, keymap, placeholder } from '@codemirror/view';
    import { defaultKeymap } from '@codemirror/commands';
    let { block, api } = $props();
    let host, view, current, replacing = false;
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
                EditorView.contentAttributes.of({ 'aria-label': 'Text content' }),
                keymap.of([{ key: 'Mod-z', run: () => api.history('undo'), shift: () => api.history('redo') }, {key:'Mod-y',run:()=>api.history('redo')}, ...defaultKeymap]) ] }),
            dispatchTransactions(transactions, editor) {
                editor.update(transactions);
                if (replacing || !transactions.some(transaction => transaction.docChanged)) return;
                const updated = api.editText(current, editor.state.doc.toString());
                if (updated) current = updated;
                else replace(current.text);
            }
        });
        return () => view.destroy();
    });
    $effect(() => { if (view) { current = block; replace(block.text); } });
</script>
<div class="text-content-editor" bind:this={host}></div>
<style>
    .text-content-editor { flex: 1; min-height: 100px; color: var(--ui-text); background: var(--ui-surface); font: 14px/1.65 system-ui, sans-serif; }
    .text-content-editor :global(.cm-editor) { height: 100%; }
    .text-content-editor :global(.cm-content) { padding: 12px; min-height: 100px; }
    .text-content-editor :global(.cm-scroller) { overflow: auto; font-family: inherit; }
    .text-content-editor :global(.cm-focused) { outline: none; }
</style>
