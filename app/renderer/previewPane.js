// The view owns visibility and the sandboxed frame, never compiler or host APIs.
function createPreviewPane(root, events, translate = value => value) {
    const modes = root.ownerDocument.querySelector('.preview-modes');
    const frame = root.querySelector('iframe');
    const debug = root.querySelector('#player');
    const web = root.querySelector('#web-preview');
    const status = root.ownerDocument.querySelector('.preview-status');
    const toolbar = modes.closest('#toolbar');
    const surface = root.closest('.window');
    // The actual pane width includes sidebar visibility, user sizing and window resizing.
    // Share it with the header rather than maintaining a second split ratio.
    const measure = () => {
        surface.style.setProperty('--ui-preview-width', root.getBoundingClientRect().width + 'px');
        surface.style.setProperty('--ui-toolbar-height', toolbar.getBoundingClientRect().height + 'px');
    };
    const Observer = root.ownerDocument.defaultView.ResizeObserver;
    const observer = Observer ? new Observer(measure) : null;
    if (observer) { observer.observe(root); observer.observe(toolbar); measure(); }
    let state = { previewMode: 'debug', previewStatus: 'off', previewUrl: null }, dirty = false;
    const subscriptions = [];
    for (const button of modes.querySelectorAll('[data-preview-mode]')) {
        const listener = () => events.selectMode(button.dataset.previewMode);
        button.addEventListener('click', listener);
        subscriptions.push(() => button.removeEventListener('click', listener));
    }
    function render() {
        const isWeb = state.previewMode === 'web';
        debug.hidden = isWeb;
        web.hidden = !isWeb;
        for (const button of modes.querySelectorAll('[data-preview-mode]')) {
            button.setAttribute('aria-pressed', String(button.dataset.previewMode === state.previewMode));
        }
        let message;
        if (state.previewStatus === 'error') {
            message = translate(state.previewUrl ? 'Showing the last successful build.' : 'Preview not ready.') + ' ' +
                (state.previewError || '') + ' ' + translate('Fix the problem and save again.');
        } else if (dirty) message = translate('Save to update preview.');
        else if (state.previewStatus === 'building') message = translate('Updating preview...');
        else if (!state.previewUrl) message = translate('Waiting for the first successful saved build.');
        else if (state.templateRestarted) message = translate('Template changed · Web preview restarted.');
        else message = '';
        status.textContent = message;
        status.hidden = !isWeb || !message;
        status.dataset.state = state.previewStatus;
        if (state.previewUrl && frame.getAttribute('src') !== state.previewUrl) frame.src = state.previewUrl;
    }
    render();
    return {
        setState(next) {
            if (next.previewUrl) {
                const url = new URL(next.previewUrl);
                if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.username || url.password) {
                    throw new Error('A preview must use the loopback HTTP server.');
                }
            }
            state = { ...state, ...next };
            render();
        },
        setDirty(value) { dirty = !!value; render(); },
        restart() { if (state.previewUrl) frame.src = state.previewUrl; },
        dispose() { if (observer) observer.disconnect(); for (const unsubscribe of subscriptions.splice(0)) unsubscribe(); }
    };
}

module.exports = { createPreviewPane };
