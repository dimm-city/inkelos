const { it: test, afterEach } = require('mocha');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { JSDOM } = require('jsdom');

const windows = [];
afterEach(() => { for (const window of windows.splice(0)) window.close(); });
async function fixture() {
    const renderer = path.join(__dirname, '../renderer');
    const dom = new JSDOM(fs.readFileSync(path.join(renderer, 'index.html'), 'utf8'), { runScripts: 'outside-only' });
    const { window } = dom; windows.push(window);
    await new Promise(resolve => window.addEventListener('load', resolve));
    window.eval(fs.readFileSync(path.join(renderer, 'jquery-2.2.3.min.js'), 'utf8'));
    const exports = {}, realRequire = createRequire(path.join(renderer, 'toolbarView.js'));
    window.Function('require', 'exports', fs.readFileSync(path.join(renderer, 'toolbarView.js'), 'utf8'))(name => {
        if (name === './jquery-2.2.3.min.js') return window.jQuery;
        if (name === './i18n.js') return { _: text => text };
        return realRequire(name);
    }, exports);
    await new Promise(resolve => window.setTimeout(resolve, 0));
    const calls = [];
    exports.ToolbarView.setEvents({
        toggleSidebar: (...args) => calls.push(['sidebar', ...args]),
        navigateBack: () => calls.push(['back']), navigateForward: () => calls.push(['forward']),
        rewind: () => calls.push(['restart']), stepBack: () => calls.push(['step']),
        selectIssue: issue => calls.push(['issue', issue]), didSetTitle: title => calls.push(['title', title]),
        chooseWebTemplate: () => calls.push(['templates']), openBrowserPreview: () => calls.push(['preview']),
        exportForWeb: () => calls.push(['export'])
    });
    return { window, document: window.document, view: exports.ToolbarView, calls };
}

test('toolbar navigation and play controls preserve the existing controller callbacks', async () => {
    const { document, calls } = await fixture();
    for (const name of ['nav-toggle', 'knot-toggle', 'nav-back', 'nav-forward', 'step-back', 'rewind']) document.querySelector('.button.' + name).click();
    assert.deepEqual(calls.map(call => call[0]), ['sidebar', 'sidebar', 'back', 'forward', 'step', 'restart']);
    assert.deepEqual(calls[0].slice(1), ['#file-nav-wrapper', '.nav-toggle.button']);
});

test('navigation, diagnostics and preview actions live beside the task they control', async () => {
    const { document } = await fixture();
    assert.equal(document.querySelector('#toolbar .problems-toggle'), null, 'Problems belongs in the bottom status bar');
    assert(document.querySelector('#workspace-status .problems-toggle'));
    assert(document.querySelector('#workspace-status #compile-status'));
    for (const name of ['step-back', 'rewind']) assert(document.querySelector('#preview-pane .preview-modes .' + name));
    for (const name of ['web-template', 'browser-preview', 'web-export']) assert(document.querySelector('#web-status .' + name));
    for (const name of ['nav-toggle', 'knot-toggle']) assert(document.querySelector('#navigation-toolbar .' + name));
    for (const name of ['nav-back', 'nav-forward']) assert(document.querySelector('#toolbar .' + name));
    assert.equal(document.querySelector('.author-mode-switch').querySelectorAll('[data-author-mode]').length, 2);
    assert(document.querySelector('#workspace-status #author-status'), 'File/save status belongs at the bottom');
    assert.equal(document.querySelector('#toolbar').parentElement.id, 'author-pane');
    assert.equal(document.querySelector('.preview-modes').parentElement.id, 'preview-pane');
    assert.equal(document.querySelector('.preview-content .preview-modes'), null, 'Preview content has no second toolbar');
    const actions = document.querySelector('.preview-actions'), modes = document.querySelector('.preview-mode-switch');
    assert(actions.compareDocumentPosition(modes) & 4, 'Contextual actions precede the mode switch in keyboard order');
});

test('Web options are contextual, close after an action, and Escape returns focus', async () => {
    const { window, document, view, calls } = await fixture();
    const menu = document.querySelector('#web-status');
    assert.equal(menu.hidden, true);
    view.setPreviewMode('web'); assert.equal(menu.hidden, false);
    menu.open = true;
    document.querySelector('.web-template').click();
    assert.equal(menu.open, false); assert.deepEqual(calls, [['templates']]);
    menu.open = true; document.querySelector('.web-export').focus();
    menu.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    assert.equal(menu.open, false); assert.equal(document.activeElement, menu.querySelector('summary'));
    menu.open = true; view.setPreviewMode('debug');
    assert.equal(menu.hidden, true); assert.equal(menu.open, false);
});

test('toolbar title and compile visibility preserve existing behavior', async () => {
    const { document, view, calls } = await fixture();
    view.setTitle('<chapter & title>');
    assert.equal(document.querySelector('h1.title').textContent, '<chapter & title>');
    assert.deepEqual(calls, [['title', '<chapter & title>']]);
    view.setBusySpinnerVisible(true);
    assert.notEqual(document.querySelector('.busySpinner').style.display, 'none');
    view.setBusySpinnerVisible(false);
    assert.equal(document.querySelector('.busySpinner').style.display, 'none');
});

test('compiler findings preserve source-navigation callbacks', async () => {
    const { document, view, calls } = await fixture();
    const warning = { type: 'WARNING', filename: 'chapter.ink', lineNumber: 3, message: 'Warning fixture' };
    const error = { type: 'ERROR', filename: 'main.ink', lineNumber: 2, message: 'Error fixture' };
    view.updateIssueSummary([warning, error]);
    document.querySelector('.issue-popup .row, #problems-panel [data-issue-index]').click();
    assert.equal(calls[0][0], 'issue'); assert.equal(calls[0][1], warning);
});

test('primary toolbar actions are named native buttons and web controls reuse controller callbacks', async () => {
    const { document, view, calls } = await fixture();
    assert.equal(document.querySelector('#toolbar').getAttribute('role'), 'group');
    for (const name of ['nav-toggle', 'knot-toggle', 'nav-back', 'nav-forward', 'step-back', 'rewind', 'problems-toggle']) {
        const control = document.querySelector('.button.' + name);
        assert.equal(control.tagName, 'BUTTON', name);
        assert(control.textContent.trim() || control.getAttribute('aria-label'), name + ' needs an accessible name');
    }
    for (const name of ['web-template', 'browser-preview', 'web-export']) document.querySelector('.button.' + name).click();
    assert.deepEqual(calls.map(call => call[0]), ['templates', 'preview', 'export']);
    view.setBusySpinnerVisible(true); assert.match(document.querySelector('#compile-status').textContent, /Checking/);
    view.setBusySpinnerVisible(false); assert.match(document.querySelector('#compile-status').textContent, /Ready/);
});

test('Problems classifies runtime warnings without mutating compiler data and exposes locations', async () => {
    const { document, view } = await fixture();
    const issues = [
        { type: 'TODO', filename: 'notes.ink', lineNumber: 9, message: 'Write ending' },
        { type: 'RUNTIME WARNING', filename: 'chapter.ink', lineNumber: 4, message: 'Runtime warning' },
        { type: 'ERROR', filename: 'main.ink', lineNumber: 2, message: 'Fix target' }
    ];
    const original = issues.slice(); view.updateIssueSummary(issues);
    assert.deepEqual(issues, original);
    const rows = [...document.querySelectorAll('#problems-panel [data-issue-index]')];
    assert.equal(rows.length, 3);
    assert.match(rows[0].textContent, /notes\.ink:9/);
    assert.match(rows[0].textContent, /Write ending/);
    assert.match(document.querySelector('.problems-toggle').textContent, /3/);
    assert.equal(document.querySelector('#problems-panel').hidden, false);
});

test('Problems preserves compiler navigation order across files, static/runtime findings and filters', async () => {
    const { window, document, view, calls } = await fixture();
    const issues = [
        { type: 'ERROR', filename: 'zebra.ink', lineNumber: 2, message: 'Static error first' },
        { type: 'ERROR', filename: 'alpha.ink', lineNumber: 8, message: 'Static error second' },
        { type: 'RUNTIME ERROR', filename: 'middle.ink', lineNumber: 1, message: 'Runtime error third' },
        { type: 'WARNING', filename: 'zebra.ink', lineNumber: 4, message: 'Static warning fourth' },
        { type: 'RUNTIME WARNING', filename: 'alpha.ink', lineNumber: 3, message: 'Runtime warning fifth' },
        { type: 'TODO', filename: 'notes.ink', lineNumber: 1, message: 'Write ending sixth' }
    ];
    const original = issues.slice();
    const visibleMessages = () => [...document.querySelectorAll('#problem-results .problem-message')].map(row => row.textContent);
    view.updateIssueSummary(issues);
    assert.deepEqual(visibleMessages(), issues.map(issue => issue.message));
    const severity = document.querySelector('#problem-severity');
    severity.value = 'warning'; severity.dispatchEvent(new window.Event('change'));
    assert.deepEqual(visibleMessages(), issues.filter(issue => issue.type.includes('WARNING')).map(issue => issue.message));
    const search = document.querySelector('#problem-search');
    search.value = 'alpha'; search.dispatchEvent(new window.Event('input'));
    assert.deepEqual(visibleMessages(), ['Runtime warning fifth']);
    document.querySelector('#problem-results button').click();
    assert.equal(calls[0][1], issues[4]);
    assert.deepEqual(issues, original);
});

test('Problems filters by severity and text, persists across updates, and keeps the empty state visible', async () => {
    const { window, document, view } = await fixture();
    const error = { type: 'ERROR', filename: 'main.ink', lineNumber: 2, message: 'Missing target' };
    const warning = { type: 'WARNING', filename: 'chapter.ink', lineNumber: 7, message: 'Loose end' };
    view.updateIssueSummary([error, warning]);
    const severity = document.querySelector('#problem-severity'), search = document.querySelector('#problem-search');
    severity.value = 'warning'; severity.dispatchEvent(new window.Event('change'));
    assert.equal(document.querySelectorAll('#problems-panel [data-issue-index]').length, 1);
    search.value = 'chapter'; search.dispatchEvent(new window.Event('input'));
    view.updateIssueSummary([error, warning, { ...warning, filename: 'other.ink' }]);
    assert.equal(severity.value, 'warning'); assert.equal(search.value, 'chapter');
    assert.equal(document.querySelectorAll('#problems-panel [data-issue-index]').length, 1);
    view.clearIssueSummary();
    assert.equal(document.querySelector('#problems-panel').hidden, false);
    assert.match(document.querySelector('#problem-results').textContent, /No problems/);
});

test('Problems uses text rather than HTML and supports Escape/close focus return', async () => {
    const { window, document, view, calls } = await fixture();
    const issue = { type: 'ERROR', filename: '<file>.ink', lineNumber: 1, message: '<img src=x onerror=alert(1)> & error' };
    view.updateIssueSummary([issue]);
    const row = document.querySelector('#problems-panel [data-issue-index]');
    assert.equal(row.tagName, 'BUTTON'); assert.equal(row.querySelector('img'), null);
    assert(row.textContent.includes(issue.message)); row.click(); assert.equal(calls[0][1], issue);
    row.focus(); row.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    assert.equal(document.querySelector('#problems-panel').hidden, true);
    assert.equal(document.activeElement, document.querySelector('.problems-toggle'));
    assert.equal(document.activeElement.getAttribute('aria-expanded'), 'false');
});

test('web state is persistent plain text and play controls target the visible runtime mode', async () => {
    const { document, view } = await fixture();
    view.setWebState({ templateName: '<Custom & player>', previewMode: 'web', directory: '/exports/<game>' });
    const summary = document.querySelector('#web-status');
    assert(summary.textContent.includes('<Custom & player>'));
    assert.equal(summary.querySelector('.web-location'), null, 'The export dialog owns folder selection');
    assert.equal(summary.querySelector('custom'), null);
    assert.equal(document.querySelector('.step-back').hidden, true);
    assert.equal(document.querySelector('.rewind').textContent, 'Rewind');
    assert.equal(document.querySelector('.rewind').hidden, false);
    assert.equal(document.querySelector('.browser-preview').textContent, 'Open in browser');
    view.setPreviewMode('debug');
    assert.equal(document.querySelector('.step-back').hidden, false);
    assert.equal(document.querySelector('.rewind').textContent, 'Rewind');
    assert.equal(document.querySelector('.rewind').hidden, false);
});

test('closing Problems is respected across compile resets and refreshes', async () => {
    const { document, view } = await fixture();
    const issue = { type: 'ERROR', filename: 'story.ink', lineNumber: 3, message: 'Missing target' };
    view.updateIssueSummary([issue]);
    document.querySelector('.problems-close').click();
    view.clearIssueSummary(); view.updateIssueSummary([issue]);
    assert.equal(document.querySelector('#problems-panel').hidden, true);
    document.querySelector('.problems-toggle').click();
    assert.equal(document.querySelector('#problems-panel').hidden, false);
});

test('a compiler refresh preserves keyboard focus on the same problem', async () => {
    const { document, view } = await fixture();
    const issue = { type: 'WARNING', filename: 'chapter.ink', lineNumber: 8, message: 'Loose end' };
    view.updateIssueSummary([issue]); document.querySelector('.problems-toggle').click();
    document.querySelector('#problem-results button').focus();
    view.updateIssueSummary([{...issue}, { type: 'TODO', filename: 'other.ink', lineNumber: 9, message: 'Write ending' }]);
    assert.match(document.activeElement.textContent, /Loose end/);
});

test('compile status announces problems instead of reporting Ready after failed checks', async () => {
    const { document, view } = await fixture();
    view.setBusySpinnerVisible(true);
    view.updateIssueSummary([{ type: 'ERROR', filename: 'story.ink', lineNumber: 3, message: 'Missing target' }]);
    assert.match(document.querySelector('#compile-status').textContent, /Checking/);
    view.setBusySpinnerVisible(false);
    assert.match(document.querySelector('#compile-status').textContent, /Problems: 1/);
    view.clearIssueSummary(); assert.match(document.querySelector('#compile-status').textContent, /Ready/);
});
