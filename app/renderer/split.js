const minimumPaneWidth = 100;
const preferredRatio = split => parseFloat(split.style.getPropertyValue('--split-ratio'));
const bounds = width => width > 0 ? Math.min(minimumPaneWidth / width, 0.5) : 0.5;
function clamp(ratio, width, rightMinimum = minimumPaneWidth) {
    const minimum = bounds(width), maximum = width > 0 ? Math.max(minimum, 1 - rightMinimum / width) : 0.5;
    return Math.max(minimum, Math.min(maximum, ratio));
}

// Reserve room for both authoring and playback beside the navigation panel.
function sidebarSize(split, width) {
    const ratio = preferredRatio(split);
    return width * clamp(Number.isFinite(ratio) ? ratio : 200 / width, width, minimumPaneWidth * 2);
}

function initializeSplitters(document, { onChange = () => {}, resize = () => {}, translate = text => text } = {}) {
    const window = document.defaultView, cleanups = [];
    const surface = document.querySelector('.window') || document.documentElement;
    let drag = null;
    const entries = [...document.querySelectorAll('.split')].map(split => {
        const left = split.previousElementSibling, right = split.nextElementSibling;
        const key = left.classList.contains('sidebar') ? 'sidebar' : 'editor';
        if (!left.id) left.id = key;
        split.setAttribute('role', 'separator'); split.tabIndex = 0;
        split.setAttribute('aria-orientation', 'vertical'); split.setAttribute('aria-controls', left.id);
        split.setAttribute('aria-label', translate(key === 'sidebar' ? 'Resize files and outline' : 'Resize editor and preview'));
        return { split, left, right, parent: split.parentElement, key };
    });
    const panels = [...document.querySelectorAll('[data-collapse-panel]')].map(button => ({
        button, key: button.dataset.collapsePanel, pane: document.getElementById(button.getAttribute('aria-controls'))
    }));
    function setCollapsed(panel, collapsed) {
        if (collapsed && panel.pane.contains(document.activeElement)) panel.button.focus();
        panel.pane.classList.toggle('panel-collapsed', collapsed);
        const label = translate((collapsed ? 'Expand ' : 'Collapse ') + (panel.key === 'sidebar' ? 'Files and Outline panel' : 'Debug and Preview panel'));
        panel.button.setAttribute('aria-label', label); panel.button.title = label;
        panel.button.setAttribute('aria-expanded', String(!collapsed));
        const pointsLeft = panel.key === 'sidebar' ? !collapsed : collapsed;
        panel.button.querySelector('.icon').className = 'icon icon-' + (pointsLeft ? 'left-open' : 'right-open');
        if (collapsed) for (const menu of panel.pane.querySelectorAll('details[open]')) menu.open = false;
    }
    const visible = entry => !entry.split.classList.contains('hidden') && window.getComputedStyle(entry.split).display !== 'none'
        && window.getComputedStyle(entry.left).display !== 'none';
    function current(entry) {
        const parent = entry.parent.getBoundingClientRect(), chosen = preferredRatio(entry.split);
        if (entry.key === 'sidebar') return parent.width > 0 ? sidebarSize(entry.split, parent.width) / parent.width : 0.5;
        return Number.isFinite(chosen) ? chosen : 0.5;
    }
    function apply(entry) {
        const width = entry.parent.getBoundingClientRect().width, ratio = clamp(current(entry), width, entry.key === 'sidebar' ? minimumPaneWidth * 2 : minimumPaneWidth);
        entry.split.setAttribute('aria-valuemin', String(Math.round(bounds(width) * 100)));
        entry.split.setAttribute('aria-valuemax', String(Math.round(clamp(1, width, entry.key === 'sidebar' ? minimumPaneWidth * 2 : minimumPaneWidth) * 100)));
        entry.split.setAttribute('aria-valuenow', String(Math.round(ratio * 100)));
        if (!visible(entry)) return;
        const left = entry.key === 'sidebar' && !Number.isFinite(preferredRatio(entry.split))
            ? `${sidebarSize(entry.split, width)}px` : `${ratio * 100}%`;
        if (entry.key === 'sidebar') {
            entry.split.style.left = left; entry.right.style.left = left; entry.left.style.width = left;
        } else entry.parent.style.setProperty('--editor-width', left);
    }
    function applyAll() { for (const entry of entries) apply(entry); resize(); }
    function layout() {
        const result = Object.fromEntries(panels.map(panel => [panel.key + 'Collapsed', panel.pane.classList.contains('panel-collapsed')]));
        for (const entry of entries) {
            const value = preferredRatio(entry.split);
            if (Number.isFinite(value)) result[entry.key] = value;
        }
        return result;
    }
    function choose(entry, value) {
        entry.split.style.setProperty('--split-ratio', String(clamp(value, entry.parent.getBoundingClientRect().width, entry.key === 'sidebar' ? minimumPaneWidth * 2 : minimumPaneWidth)));
        applyAll();
    }
    function finish(cancel = false) {
        if (!drag) return;
        const { entry, id, before, original, changed } = drag; drag = null;
        surface.classList.remove('pane-resizing');
        if (entry.split.hasPointerCapture(id)) entry.split.releasePointerCapture(id);
        if (cancel) {
            entry.split.style.setProperty('--split-ratio', String(Number.isFinite(before) ? before : original));
            applyAll();
            if (!Number.isFinite(before)) entry.split.style.removeProperty('--split-ratio');
        } else if (changed && preferredRatio(entry.split) !== before) onChange(layout());
    }
    for (const entry of entries) {
        const listen = (name, callback) => {
            entry.split.addEventListener(name, callback);
            cleanups.push(() => entry.split.removeEventListener(name, callback));
        };
        listen('pointerdown', event => {
            if (drag || event.button !== 0 || event.isPrimary === false) return;
            drag = { entry, id: event.pointerId, before: preferredRatio(entry.split), original: current(entry), changed: false };
            entry.split.setPointerCapture(event.pointerId); surface.classList.add('pane-resizing'); event.preventDefault();
        });
        listen('pointermove', event => {
            if (!drag || drag.entry !== entry || drag.id !== event.pointerId) return;
            const parent = entry.parent.getBoundingClientRect();
            if (parent.width > 0) { drag.changed = true; choose(entry, (event.clientX - parent.left) / parent.width); }
            event.preventDefault();
        });
        listen('pointerup', event => { if (drag?.entry === entry && drag.id === event.pointerId) finish(); });
        listen('pointercancel', event => { if (drag?.entry === entry && drag.id === event.pointerId) finish(true); });
        listen('lostpointercapture', event => { if (drag?.entry === entry && drag.id === event.pointerId) finish(true); });
        listen('keydown', event => {
            const step = event.shiftKey ? 0.1 : 0.01;
            const actual = clamp(current(entry), entry.parent.getBoundingClientRect().width);
            const next = { ArrowLeft: actual - step, ArrowRight: actual + step, Home: 0, End: 1 }[event.key];
            if (next === undefined) return;
            event.preventDefault(); choose(entry, next); onChange(layout());
        });
    }
    for (const panel of panels) {
        setCollapsed(panel, false);
        const listener = () => {
            panel.button.focus();
            setCollapsed(panel, !panel.pane.classList.contains('panel-collapsed'));
            applyAll(); onChange(layout());
        };
        panel.button.addEventListener('click', listener);
        cleanups.push(() => panel.button.removeEventListener('click', listener));
    }
    window.addEventListener('resize', applyAll);
    const observer = window.ResizeObserver && new window.ResizeObserver(changes => {
        for (const entry of entries) if (changes.some(({ target }) => target === entry.parent)) apply(entry);
        resize();
    });
    if (observer) for (const entry of entries) observer.observe(entry.parent);
    applyAll();
    return {
        setLayout(values = {}) {
            for (const panel of panels) setCollapsed(panel, values[panel.key + 'Collapsed'] === true);
            for (const entry of entries) {
                const value = values[entry.key];
                if (Number.isFinite(value) && value >= 0 && value <= 1) entry.split.style.setProperty('--split-ratio', String(value));
            }
            applyAll();
        },
        dispose() {
            finish(true); for (const cleanup of cleanups) cleanup();
            window.removeEventListener('resize', applyAll); if (observer) observer.disconnect();
        }
    };
}

module.exports = { initializeSplitters, sidebarSize };
