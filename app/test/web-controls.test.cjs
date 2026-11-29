const { it: test } = require('mocha');
const assert = require('node:assert/strict');
function fixture() {
    const { connectWebControls } = require('../renderer/webControls.js');
    const calls = [], states = [], errors = []; let listener, subscribed = true;
    const host = {
        chooseWebTemplate: async () => { calls.push('template'); },
        selectPreviewMode: async mode => { calls.push(['mode', mode]); },
        openBrowserPreview: async () => { calls.push('browser'); },
        exportForWeb: async () => { calls.push('export'); },
        onState(callback) { listener = callback; return () => { subscribed = false; }; }
    };
    const controls = connectWebControls({ setWebState: value => states.push(value) }, host, error => errors.push(error.message));
    return { controls, host, calls, states, errors, send: value => listener(value), subscribed: () => subscribed };
}
test('web controls delegate named user actions to the host without owning filesystem or project state', async () => {
    const f = fixture();
    await f.controls.chooseWebTemplate(); await f.controls.openBrowserPreview(); await f.controls.exportForWeb();
    assert.deepEqual(f.calls, ['template', 'browser', 'export']);
});
test('web controls render host state and unsubscribe when their owner closes', () => {
    const f = fixture(), state = { templateName: '<player>', directory: '/game', previewEnabled: true };
    f.send(state); assert.deepEqual(f.states, [state]); f.controls.dispose(); assert.equal(f.subscribed(), false);
});
test('host action failures are reported without losing the controls or duplicating actions', async () => {
    const f = fixture(); f.host.exportForWeb = async () => { throw new Error('output unavailable'); };
    await f.controls.exportForWeb(); await f.controls.chooseWebTemplate();
    assert.deepEqual(f.errors, ['output unavailable']); assert.deepEqual(f.calls, ['template']);
});
test('web controls keep mode selection separate from explicit external-browser opening', async () => {
    const f = fixture(); await f.controls.selectPreviewMode('web'); await f.controls.openBrowserPreview();
    assert.deepEqual(f.calls, [['mode', 'web'], 'browser']);
});
test('obsolete preview toggle is not part of the renderer controls', () => {
    assert.equal(fixture().controls.toggleBrowserPreview, undefined);
});
