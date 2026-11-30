async function trackSourceLifecycle(page) {
    await page.evaluate(() => {
        const project = require('./inkProject').InkProject.currentProject, view = project.activeInkFile.document.view;
        const parent = document.querySelector('#editor'), dom = view.dom;
        const state = () => ({ present: !!parent.querySelector('.cm-editor'), connected: dom.isConnected, ownerMatches: dom.ownerDocument === document, destroyed: view.destroyed, parent: dom.parentElement?.id });
        window.sourceLifecycle = [{ operation: 'initial', ...state() }];
        const remove = dom.remove;
        dom.remove = function() { window.sourceLifecycle.push({ operation: 'remove', stack: new Error().stack, ...state() }); return remove.call(this); };
        new MutationObserver(() => { if (!parent.contains(dom)) window.sourceLifecycle.push({ operation: 'detached', ...state() }); }).observe(parent, { childList: true });
    });
}
module.exports = { trackSourceLifecycle };
