/** Connect the toolbar to named host capabilities; the view never owns host APIs. */
function connectWebControls(toolbar, host, reportError) {
    const run = action => Promise.resolve().then(action).catch(reportError);
    const unsubscribe = host.onState(state => toolbar.setWebState(state));
    return {
        chooseWebTemplate: () => run(() => host.chooseWebTemplate()),
        selectPreviewMode: mode => run(() => host.selectPreviewMode(mode)),
        openBrowserPreview: () => run(() => host.openBrowserPreview()),
        exportForWeb: () => run(() => host.exportForWeb()),
        dispose: unsubscribe
    };
}

module.exports = { connectWebControls };
