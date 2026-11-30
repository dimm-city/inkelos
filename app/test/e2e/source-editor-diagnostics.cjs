// Temporary cross-platform diagnostics for the macOS source-view disappearance.
async function trackSourceEditor(page) {
    await page.evaluate(() => {
        const source = document.querySelector('#editor .cm-editor');
        window.sourceEditorDiagnostics = { source, removals: [] };
        const record = (operation, node) => {
            if (node && (node === source || node.contains?.(source))) window.sourceEditorDiagnostics.removals.push({ operation, stack: new Error().stack, active: document.activeElement?.outerHTML?.slice(0, 250) });
        };
        for (const [prototype, name] of [[Node.prototype, 'removeChild'], [Node.prototype, 'replaceChild'], [Element.prototype, 'remove'], [Element.prototype, 'replaceChildren']]) {
            const original = prototype[name];
            prototype[name] = function(...args) { record(name, name === 'remove' || name === 'replaceChildren' ? this : args[name === 'replaceChild' ? 1 : 0]); return original.apply(this, args); };
        }
        new MutationObserver(records => { for (const record of records) for (const node of record.removedNodes) if (node === source || node.contains?.(source)) window.sourceEditorDiagnostics.removals.push({ operation: 'observed removal', active: document.activeElement?.outerHTML?.slice(0, 250) }); }).observe(document.documentElement, { childList: true, subtree: true });
    });
}
module.exports = { trackSourceEditor };
