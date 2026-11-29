const i18n = require('./i18n.js');
const { createProblemsPanel } = require('./problemsPanel.js');

let events = {}, checking = false, issueCount = 0;
const toolbar = document.querySelector('.window');
const webOptions = toolbar.querySelector('#web-status');
for (const button of toolbar.querySelectorAll('[aria-label]')) button.setAttribute('aria-label', i18n._(button.getAttribute('aria-label')));
const problems = createProblemsPanel(document.querySelector('#problems-panel'),
    toolbar.querySelector('.problems-toggle'), issue => events.selectIssue(issue), text => i18n._(text));
const actions = {
    'nav-toggle': () => events.toggleSidebar('#file-nav-wrapper', '.nav-toggle.button'),
    'knot-toggle': () => events.toggleSidebar('#knot-stitch-wrapper', '.knot-toggle.button'),
    'nav-back': () => events.navigateBack(), 'nav-forward': () => events.navigateForward(),
    'step-back': () => events.stepBack(), rewind: () => events.rewind(),
    'web-template': () => events.chooseWebTemplate(),
    'browser-preview': () => events.openBrowserPreview(), 'web-export': () => events.exportForWeb()
};
function closeWebOptions() {
    if (webOptions.contains(document.activeElement)) webOptions.querySelector('summary').focus();
    webOptions.open = false;
}
for (const [name, action] of Object.entries(actions)) toolbar.querySelector('.' + name).addEventListener('click', () => {
    closeWebOptions();
    action();
});
webOptions.addEventListener('keydown', event => {
    if (event.key === 'Escape' && webOptions.open) {
        event.preventDefault(); event.stopPropagation(); closeWebOptions();
    }
});

function renderCompileStatus() {
    toolbar.querySelector('#compile-status').textContent = checking ? i18n._('Checking story...') :
        issueCount ? i18n._('Problems') + ': ' + issueCount : i18n._('Ready');
}

function updateIssueSummary(issues) {
    issueCount = issues.length;
    problems.update(issues);
    renderCompileStatus();
}

exports.ToolbarView = {
    setEvents(value) { events = value; },
    updateIssueSummary,
    clearIssueSummary: () => updateIssueSummary([]),
    setTitle(title) {
        document.querySelector('h1.title').textContent = title;
        events.didSetTitle(title);
    },
    setBusySpinnerVisible(busy) {
        checking = busy;
        toolbar.querySelector('.busySpinner').style.display = busy ? 'block' : 'none';
        renderCompileStatus();
    },
    setPreviewMode(mode) {
        const isWeb = mode === 'web';
        webOptions.hidden = !isWeb;
        if (!isWeb) webOptions.open = false;
        toolbar.querySelector('.step-back').hidden = isWeb;
        const restart = toolbar.querySelector('.rewind');
        restart.textContent = i18n._('Rewind');
        restart.title = i18n._(isWeb ? 'Reload the Web game; saved games are retained' : 'Restart story');
    },
    setWebState({ templateName = 'Classic', previewMode = 'debug' } = {}) {
        toolbar.querySelector('.web-template').textContent =
            i18n._('Template') + ': ' + templateName + '…';
        exports.ToolbarView.setPreviewMode(previewMode);
    }
};

exports.ToolbarView.setWebState();
