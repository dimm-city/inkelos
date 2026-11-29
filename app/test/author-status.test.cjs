const { it: test, afterEach } = require('mocha');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const windows = [];
afterEach(() => { for (const window of windows.splice(0)) window.close(); });
function fixture(overrides = {}) {
    const dom = new JSDOM('<main><input id="editor"><section id="author-status"></section></main>');
    windows.push(dom.window);
    const root = dom.window.document.querySelector('section'), calls = [];
    const actions = Object.fromEntries(['save', 'keep', 'reload', 'restore', 'discard'].map(name => [name, async () => calls.push(name)]));
    const { createAuthorStatus } = require('../renderer/authorStatus.js');
    const view = createAuthorStatus(root, { ...actions, ...overrides });
    return { root, view, calls, document: dom.window.document };
}
const settle = () => new Promise(resolve => setImmediate(resolve));
test('file status names dirty/saving/saved/failed states without stealing editor focus', () => {
    const f = fixture(); f.document.querySelector('input').focus();
    for (const [phase, label] of [['dirty', 'Unsaved'], ['saving', 'Saving'], ['saved', 'Saved'], ['failed', 'Save failed']]) {
        f.view.setState({ filename: '<chapter>.ink', phase, dirty: phase !== 'saved', message: phase === 'failed' ? '<permission denied>' : null });
        assert(f.root.textContent.includes(label)); assert(f.root.textContent.includes('<chapter>.ink'));
        assert.equal(f.document.activeElement.id, 'editor');
    }
    assert(f.root.textContent.includes('<permission denied>')); assert.equal(f.root.querySelector('chapter'), null);
    assert.equal(f.root.querySelector('[role=status]').getAttribute('aria-live'), 'polite');
    assert.equal(f.root.querySelector('.author-status-message').getAttribute('role'), 'alert');
    assert.equal(f.root.querySelector('.author-recovery-message').getAttribute('role'), 'status');
});
test('disk-conflict and recovery actions are explicit and remain until their owner resolves them', async () => {
    const f = fixture();
    f.view.setState({ filename: 'main.ink', phase: 'conflict', dirty: true, conflict: { filename: 'chapter.ink', relativePath: 'chapter.ink' } });
    const button = action => f.root.querySelector(`[data-action=${action}]`);
    assert.equal(button('reload').hidden, false); assert.match(button('reload').textContent, /discard.*reload/i);
    button('keep').click(); await settle(); button('reload').click(); await settle();
    f.view.setRecovery({ fileCount: 2, projectName: '<story>' });
    assert(f.root.textContent.includes('<story>')); assert.equal(f.root.querySelector('story'), null);
    button('restore').click(); await settle(); button('discard').click(); await settle();
    assert.deepEqual(f.calls, ['keep', 'reload', 'restore', 'discard']);
    assert.equal(button('restore').hidden, false);
    f.view.setRecovery(null); assert.equal(button('restore').hidden, true);
    f.view.setState({ phase: 'saved', dirty: false, conflict: null }); assert.equal(button('reload').hidden, true);
});
test('failed actions report recovery guidance and disposal removes action subscriptions', async () => {
    const f = fixture({ save: async () => { throw new Error('Disk full'); } });
    f.view.setState({ filename: 'main.ink', phase: 'dirty', dirty: true });
    f.root.querySelector('[data-action=save]').click(); await settle();
    assert.match(f.root.textContent, /Disk full/);
    f.view.dispose(); f.root.querySelector('[data-action=keep]').click(); await settle();
    assert.deepEqual(f.calls, []);
});
test('resolving a recovery action returns focus to the editor when its button disappears', async () => {
    let f;
    f = fixture({ restore: async () => f.view.setRecovery(null), focusEditor: () => f.document.querySelector('input').focus() });
    f.view.setRecovery({ projectName: 'Story', fileCount: 1 });
    const restore = f.root.querySelector('[data-action=restore]');
    restore.focus(); restore.click(); await settle();
    assert.equal(f.document.activeElement.id, 'editor');
});
test('a deleted source explains how to recreate it and does not offer a nonfunctional reload', () => {
    const f = fixture();
    f.view.setState({ filename: 'main.ink', phase: 'conflict', dirty: true, message: 'main.ink: changed on disk.',
        conflict: { filename: 'main.ink', relativePath: 'main.ink', deleted: true } });
    assert.match(f.root.textContent, /deleted.*save.*again/i);
    assert.equal(f.root.querySelector('[data-action=reload]').hidden, true);
    assert.equal(f.root.querySelector('[data-action=keep]').hidden, false);
});
