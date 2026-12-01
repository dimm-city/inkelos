// A small view for file state and explicit recovery/conflict decisions.
function createAuthorStatus(root, actions, translate = value => value) {
    root.innerHTML = '<div class="author-status-summary" role="status" aria-live="polite"></div>' +
        '<p class="author-status-message" role="alert"></p><p class="author-recovery-message" role="status"></p>' +
        '<p class="author-narration-message" role="status" hidden></p><div class="author-status-actions"></div>';
    const summary = root.querySelector('[role=status]');
    const message = root.querySelector('.author-status-message');
    const recoveryMessage = root.querySelector('.author-recovery-message');
    const controls = root.querySelector('.author-status-actions');
    const labels = { save: 'Save', keep: 'Keep my edits', reload: 'Discard edits and reload',
        restore: 'Restore', discard: 'Discard recovery' };
    const phases = { dirty: 'Unsaved', saving: 'Saving...', saved: 'Saved', failed: 'Save failed', conflict: 'Changed on disk' };
    let state = { filename: 'Untitled.ink', phase: 'dirty', dirty: true }, recovery = null;
    let actionError = null, recoveryError = null, busy = false;
    const subscriptions = [];
    const buttons = {};
    for (const [name, label] of Object.entries(labels)) {
        const button = root.ownerDocument.createElement('button');
        button.type = 'button'; button.dataset.action = name; button.textContent = translate(label);
        const listener = async () => {
            if (busy) return;
            const hadFocus = root.ownerDocument.activeElement === button;
            busy = true; actionError = null; render();
            try { await actions[name](); }
            catch (error) { actionError = error.message; }
            finally {
                busy = false; render();
                const active = root.ownerDocument.activeElement;
                if (hadFocus && button.hidden && (active === button || active === root.ownerDocument.body)) actions.focusEditor?.();
            }
        };
        button.addEventListener('click', listener);
        subscriptions.push(() => button.removeEventListener('click', listener));
        controls.append(button); buttons[name] = button;
    }
    const content = root.closest('.window-content') || root.parentElement;
    const footer = root.closest('#workspace-status') || root;
    const measure = () => content.style.setProperty('--ui-status-height', footer.getBoundingClientRect().height + 'px');
    const Observer = root.ownerDocument.defaultView.ResizeObserver;
    const observer = Observer ? new Observer(measure) : null;
    if (observer) observer.observe(footer);
    const setText = (element, text) => { if (element.textContent !== text) element.textContent = text; };
    function render() {
        const text = state.filename + ' · ' + translate(phases[state.phase] || phases.dirty);
        setText(summary, text);
        const conflict = state.conflict;
        const conflictMessage = conflict ? conflict.filename + ': ' + translate(conflict.deleted ?
            'The file was deleted on disk. Keep your edits, then save to create it again.' :
            'The disk copy changed. Keep your edits to save them later, or discard them and reload.') : null;
        setText(message, actionError || conflictMessage || state.message || '');
        message.hidden = !message.textContent;
        setText(recoveryMessage, recoveryError ? translate('Recovery unavailable. Save your work to disk.') + ' ' + recoveryError :
            recovery ? translate('Recover unsaved work:') + ' ' + (recovery.projectName || state.filename) +
                ' (' + recovery.fileCount + ')' : '');
        recoveryMessage.hidden = !recoveryMessage.textContent;
        for (const [name, button] of Object.entries(buttons)) {
            button.hidden = name === 'save' ? !state.dirty || !!conflict :
                name === 'keep' ? !conflict : name === 'reload' ? !conflict || conflict.deleted : !recovery;
            button.disabled = busy || state.phase === 'saving';
        }
        controls.hidden = Object.values(buttons).every(button => button.hidden);
        root.dataset.phase = state.phase;
        measure();
    }
    render();
    return {
        setNarration(value) { const element = root.querySelector('.author-narration-message'); element.textContent = value.message || ''; element.hidden = !element.textContent; measure(); },
        setState(next) { state = { ...state, ...next }; actionError = null; render(); },
        setRecovery(next) { recovery = next; actionError = null; render(); },
        setRecoveryError(error) { recoveryError = error; render(); },
        dispose() { if (observer) observer.disconnect(); for (const unsubscribe of subscriptions.splice(0)) unsubscribe(); }
    };
}
module.exports = { createAuthorStatus };
