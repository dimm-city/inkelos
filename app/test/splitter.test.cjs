const { it: test, afterEach } = require('mocha');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { JSDOM } = require('jsdom');
const windows = [];
afterEach(() => { for (const window of windows.splice(0)) window.close(); });

function fixture({ observe = false } = {}) {
    const dom = new JSDOM('<div class="window"><div id="main"><aside id="sidebar" class="sidebar" style="width:200px"><header><button data-collapse-panel="sidebar" aria-controls="sidebar" aria-expanded="true"><span class="icon"></span></button></header><nav>Files</nav></aside><div class="split" style="left:200px"></div><div class="twopane" style="left:200px"><section id="author-pane"><header id="toolbar"></header><div id="editor"></div></section><div class="split" style="left:50%"></div><section id="preview-pane"><header><button data-collapse-panel="preview" aria-controls="preview-pane" aria-expanded="true"><span class="icon"></span></button></header><iframe src="about:blank"></iframe></section></div></div></div>', { runScripts: 'outside-only' });
    const { window } = dom, document = window.document; windows.push(window);
    let width = 1000, resizes = 0, observerCallback;
    if (observe) window.ResizeObserver = class {
        constructor(callback) { observerCallback = callback; }
        observe() {}
        disconnect() {}
    };
    const main = document.querySelector('#main'), panes = document.querySelector('.twopane');
    const [sidebar, editor] = document.querySelectorAll('.split');
    const pixels = (value, available) => value.endsWith('%') ? parseFloat(value) * available / 100 : parseFloat(value) || 0;
    main.getBoundingClientRect = () => ({ left: 0, width });
    panes.getBoundingClientRect = () => { const left = pixels(panes.style.left, width); return { left, width: width - left }; };
    for (const split of [sidebar, editor]) {
        split.getBoundingClientRect = () => { const parent = split.parentElement.getBoundingClientRect(); return { left: parent.left + pixels(split === editor ? panes.style.getPropertyValue('--editor-width') || '50%' : split.style.left, parent.width), width: 1 }; };
        split.captured = new Set(); split.setPointerCapture = id => split.captured.add(id);
        split.hasPointerCapture = id => split.captured.has(id); split.releasePointerCapture = id => split.captured.delete(id);
    }
    const changes = [], { initializeSplitters } = require('../renderer/split.js');
    const splitters = initializeSplitters(document, { onChange: value => changes.push(value), resize: () => resizes++ });
    const pointer = (element, type, properties = {}) => {
        const event = new window.Event(type, { bubbles: true, cancelable: true });
        for (const [name, value] of Object.entries({ pointerId: 1, button: 0, clientX: 0, ...properties })) Object.defineProperty(event, name, { value });
        element.dispatchEvent(event); return event;
    };
    const key = (element, key, properties = {}) => element.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...properties }));
    return { window, document, main, panes, sidebar, editor, changes, splitters, pointer, key,
        width: value => width = value, resizes: () => resizes, notifyResize: target => observerCallback([{ target }]) };
}
test('splitters expose labelled keyboard separators without changing the existing pane ratio or iframe', () => {
    const f = fixture(), frame = f.document.querySelector('iframe');
    for (const split of [f.sidebar, f.editor]) {
        assert.equal(split.getAttribute('role'), 'separator'); assert.equal(split.tabIndex, 0);
        assert.equal(split.getAttribute('aria-orientation'), 'vertical'); assert(split.getAttribute('aria-label'));
        assert(f.document.getElementById(split.getAttribute('aria-controls')));
    }
    assert.equal(Number(f.editor.getAttribute('aria-valuenow')), 50);
    assert.equal(f.document.querySelector('iframe'), frame); assert.equal(frame.getAttribute('src'), 'about:blank');
    assert.deepEqual(f.changes, []);
});
test('pointer capture sizes only its adjacent panes, clamps both sides and persists once on completion', () => {
    const f = fixture(), frame = f.document.querySelector('iframe');
    assert(f.pointer(f.editor, 'pointerdown', { clientX: 600 }).defaultPrevented); assert(f.editor.captured.has(1));
    f.pointer(f.editor, 'pointermove', { clientX: 9999 });
    assert.equal(f.panes.style.getPropertyValue('--editor-width'), '87.5%');
    assert.equal(f.document.querySelector('#editor').style.right, ''); assert.equal(f.changes.length, 0);
    f.pointer(f.editor, 'pointerup'); assert(!f.editor.captured.has(1));
    assert.equal(f.changes.length, 1); assert.equal(f.changes[0].editor, 0.875);
    assert.equal(f.panes.style.left, '200px'); assert.equal(f.document.querySelector('iframe'), frame);
    assert(f.resizes() > 0);
});
test('keyboard arrows and Home/End respect bounds and have larger Shift steps', () => {
    const f = fixture();
    f.key(f.editor, 'ArrowRight'); assert.equal(f.changes.at(-1).editor, 0.51);
    f.key(f.editor, 'ArrowLeft', { shiftKey: true }); assert(Math.abs(f.changes.at(-1).editor - 0.41) < 1e-10);
    f.key(f.editor, 'Home'); assert.equal(f.changes.at(-1).editor, 0.125);
    f.key(f.editor, 'End'); assert.equal(f.changes.at(-1).editor, 0.875);
    f.key(f.sidebar, 'End'); assert.equal(f.changes.at(-1).sidebar, 0.8); // Leave 100px for each content panel.
    const count = f.changes.length; f.key(f.editor, 'Enter'); assert.equal(f.changes.length, count);
});
test('restoring layout and resizing a narrow viewport do not persist or destroy preferred ratios', () => {
    const f = fixture(); f.splitters.setLayout({ sidebar: 0.3, editor: 0.7 });
    assert.equal(f.panes.style.left, '30%'); assert.equal(f.panes.style.getPropertyValue('--editor-width'), '70%');
    f.width(250); f.window.dispatchEvent(new f.window.Event('resize'));
    assert.equal(f.panes.style.left, '40%');
    assert.equal(f.panes.style.getPropertyValue('--editor-width'), '50%'); // Two panes share the remaining 150px.
    f.width(350); f.window.dispatchEvent(new f.window.Event('resize'));
    assert.equal(parseFloat(f.panes.style.left) * 3.5, 105); // Both authoring/viewer panels retain at least 100px.
    f.width(1000); f.window.dispatchEvent(new f.window.Event('resize'));
    assert.equal(f.panes.style.left, '30%'); assert.equal(f.panes.style.getPropertyValue('--editor-width'), '70%');
    f.splitters.setLayout({ sidebar: NaN, editor: -1 });
    assert.equal(f.panes.style.getPropertyValue('--editor-width'), '70%'); assert.deepEqual(f.changes, []);
});
test('a resized editor parent does not reset an unrelated sidebar show/hide animation', () => {
    const f = fixture({ observe: true }); f.splitters.setLayout({ sidebar: 0.3, editor: 0.875 });
    // NavView is halfway through its show animation. Only .twopane resized;
    // its parent #main retained the same dimensions.
    f.sidebar.style.left = '150px'; f.document.querySelector('.sidebar').style.width = '149px'; f.panes.style.left = '150px';
    f.notifyResize(f.panes);
    assert.equal(f.panes.style.left, '150px'); assert.equal(f.sidebar.style.left, '150px');
    assert.equal(f.document.querySelector('.sidebar').style.width, '149px');
    assert.equal(f.panes.style.getPropertyValue('--editor-width'), '87.5%'); assert.deepEqual(f.changes, []);
});
test('cancelled, foreign and non-primary pointers cannot persist a layout and disposal detaches listeners', () => {
    const f = fixture();
    f.pointer(f.editor, 'pointerdown', { button: 2 }); assert(!f.editor.captured.size);
    f.pointer(f.editor, 'pointerdown'); f.pointer(f.editor, 'pointerup'); assert.deepEqual(f.changes, []);
    f.pointer(f.editor, 'pointerdown', { clientX: 600 });
    f.pointer(f.editor, 'pointermove', { pointerId: 2, clientX: 900 }); assert.equal(f.panes.style.getPropertyValue('--editor-width'), '50%');
    f.pointer(f.editor, 'pointermove', { clientX: 800 }); f.pointer(f.editor, 'pointercancel');
    assert.equal(f.panes.style.getPropertyValue('--editor-width'), '50%'); assert.equal(f.changes.length, 0);
    f.splitters.dispose(); const count = f.resizes();
    f.key(f.editor, 'End'); f.pointer(f.editor, 'pointerdown', { clientX: 900 }); f.window.dispatchEvent(new f.window.Event('resize'));
    assert.equal(f.changes.length, 0); assert.equal(f.resizes(), count); assert(!f.editor.captured.size);
});
test('a hidden sidebar retains its stored size for show/hide and defaults to a single 200px navigation panel', async () => {
    const f = fixture(), renderer = path.join(__dirname, '../renderer');
    f.document.querySelector('.sidebar').innerHTML = '<div class="nav-wrapper" id="file-nav-wrapper"></div><div class="nav-wrapper" id="knot-stitch-wrapper"></div><div class="footer"></div>';
    f.window.eval(fs.readFileSync(path.join(renderer, 'jquery-2.2.3.min.js'), 'utf8'));
    const $ = f.window.jQuery; $.fx.off = true;
    const exports = {}, realRequire = createRequire(path.join(renderer, 'navView.js'));
    f.window.Function('require', 'exports', fs.readFileSync(path.join(renderer, 'navView.js'), 'utf8'))(name => {
        if (name === './jquery-2.2.3.min.js') return $;
        if (name === './i18n.js') return { _: text => text };
        if (name === './inkFile.js') return {};
        return realRequire(name);
    }, exports);
    await new Promise(resolve => f.window.setTimeout(resolve, 0));
    exports.NavView.show(1); assert.equal(parseFloat(f.panes.style.left), 200);
    exports.NavView.show(2); assert.equal(parseFloat(f.panes.style.left), 200);
    exports.NavView.hide(); f.sidebar.classList.add('hidden');
    f.splitters.setLayout({ sidebar: 0.3 }); assert.equal(parseFloat(f.panes.style.left), 0);
    exports.NavView.show(1); assert.equal(parseFloat(f.panes.style.left), 300);
    exports.NavView.hide(); exports.NavView.show(2); assert.equal(parseFloat(f.panes.style.left), 300);
    assert.deepEqual(f.changes, []);
});

test('outer panels collapse independently without resetting sizes or replacing the player', () => {
    const f = fixture(), frame = f.document.querySelector('iframe');
    f.splitters.setLayout({ sidebar: .25, editor: .6 });
    const side = f.document.querySelector('[data-collapse-panel="sidebar"]'), preview = f.document.querySelector('[data-collapse-panel="preview"]');
    side.click(); assert(f.document.querySelector('.sidebar').classList.contains('panel-collapsed'));
    assert.equal(side.getAttribute('aria-expanded'), 'false'); assert.equal(side.getAttribute('aria-label'), 'Expand Files and Outline panel');
    assert.deepEqual(f.changes.at(-1), { sidebar: .25, editor: .6, sidebarCollapsed: true, previewCollapsed: false });
    preview.click(); assert(f.document.querySelector('#preview-pane').classList.contains('panel-collapsed'));
    assert.deepEqual(f.changes.at(-1), { sidebar: .25, editor: .6, sidebarCollapsed: true, previewCollapsed: true });
    side.click(); assert(!f.document.querySelector('.sidebar').classList.contains('panel-collapsed'));
    assert.equal(side.getAttribute('aria-expanded'), 'true'); assert.equal(f.document.activeElement, side);
    preview.click(); assert.equal(preview.getAttribute('aria-expanded'), 'true');
    assert.deepEqual(f.changes.at(-1), { sidebar: .25, editor: .6, sidebarCollapsed: false, previewCollapsed: false });
    assert.equal(f.document.querySelector('iframe'), frame); assert.equal(frame.getAttribute('src'), 'about:blank');
    f.splitters.setLayout({ sidebar: .25, editor: .6, sidebarCollapsed: true, previewCollapsed: true });
    assert.equal(side.getAttribute('aria-expanded'), 'false'); assert.equal(preview.getAttribute('aria-expanded'), 'false');
    const count = f.changes.length; f.splitters.dispose(); side.click(); assert.equal(f.changes.length, count);
});
