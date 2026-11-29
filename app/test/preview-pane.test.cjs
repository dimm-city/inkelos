const { it: test, afterEach } = require('mocha');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const windows = [];
afterEach(() => { for (const window of windows.splice(0)) window.close(); });
function fixture() {
    const dom = new JSDOM(fs.readFileSync(path.join(__dirname, '../renderer/index.html'), 'utf8'));
    const { window } = dom; windows.push(window);
    const calls = [];
    const { createPreviewPane } = require('../renderer/previewPane.js');
    const root = window.document.querySelector('#preview-pane');
    const pane = createPreviewPane(root, { selectMode: mode => calls.push(mode) });
    return { window, document: window.document, root, pane, calls };
}
test('preview modes retain both views and expose a named native switch', () => {
    const { document, root, pane, calls } = fixture();
    const player = root.querySelector('#player'), frame = root.querySelector('iframe');
    assert.equal(player.hidden, false); assert.equal(root.querySelector('#web-preview').hidden, true);
    document.querySelector('[data-preview-mode=web]').click(); assert.deepEqual(calls, ['web']);
    pane.setState({ previewMode: 'web', previewStatus: 'waiting' });
    assert.equal(player.hidden, true); assert.equal(root.querySelector('#web-preview').hidden, false);
    assert.equal(document.querySelector('[data-preview-mode=web]').getAttribute('aria-pressed'), 'true');
    pane.setState({ previewMode: 'debug' });
    assert.equal(root.querySelector('#player'), player); assert.equal(root.querySelector('iframe'), frame);
    assert.equal(player.hidden, false);
});
test('preview waits for successful builds and keeps last-good iframe during errors/dirty updates', () => {
    const { document, root, pane } = fixture(), frame = root.querySelector('iframe');
    const status = document.querySelector('.preview-status');
    assert(document.querySelector('#workspace-status .preview-status'), 'Preview messages share the bottom status bar');
    assert.equal(root.querySelector('[role=status]'), null);
    pane.setState({ previewMode: 'web', previewStatus: 'waiting' });
    assert.equal(frame.hasAttribute('src'), false);
    const url = 'http://127.0.0.1:4321/private-session/';
    pane.setState({ previewUrl: url, previewStatus: 'ready', templateName: '<Custom>' });
    assert.equal(frame.getAttribute('src'), url);
    assert.equal(status.hidden, true, 'A healthy preview has no permanent help row');
    pane.setDirty(true); assert.match(status.textContent, /Save to update/);
    assert.equal(status.hidden, false);
    pane.setState({ previewStatus: 'error', previewError: '<missing target>' });
    assert.equal(frame.getAttribute('src'), url);
    assert.equal(status.hidden, false, 'Last-good build errors remain visible');
    assert.match(status.textContent, /last successful/);
    assert(status.textContent.includes('<missing target>')); assert.equal(status.querySelector('missing'), null);
    pane.setDirty(false); pane.setState({ previewStatus: 'ready', previewError: null, templateRestarted: true });
    assert.match(status.textContent, /Template changed/);
    assert.equal(frame.getAttribute('src'), url);
    pane.setState({ previewMode: 'debug' });
    assert.equal(status.hidden, true, 'Web messages do not appear in Debug');
});
test('preview frame only accepts loopback HTTP exports and has minimal sandbox permissions', () => {
    const { root, pane } = fixture(), frame = root.querySelector('iframe');
    assert.equal(frame.getAttribute('sandbox'), 'allow-scripts allow-same-origin');
    assert.equal(frame.title, 'Web game preview');
    for (const url of ['file:///etc/passwd', 'javascript:alert(1)', 'https://example.com/', 'http://127.0.0.1.evil.test/']) {
        assert.throws(() => pane.setState({ previewUrl: url }), /loopback/);
    }
    assert.equal(frame.hasAttribute('src'), false);
});
