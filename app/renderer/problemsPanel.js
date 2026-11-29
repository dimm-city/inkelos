// This component owns its findings, filters, rendering and focus. It receives
// compiler data and a navigation callback; it has no project or host dependency.
function createProblemsPanel(root, toggle, onSelect, translate = text => text) {
    const document = root.ownerDocument;
    const severity = root.querySelector('#problem-severity');
    const search = root.querySelector('#problem-search');
    const results = root.querySelector('#problem-results');
    const count = toggle.querySelector('.problem-count');
    let issues = [], dismissed = false;
    const kind = issue => issue.type.includes('ERROR') ? 'error' : issue.type.includes('WARNING') ? 'warning' : 'info';
    const priority = { error: 0, warning: 1, info: 2 };
    const labels = { error: translate('Error'), warning: translate('Warning'), info: translate('Note') };

    function setOpen(open, focus = false) {
        root.hidden = !open;
        toggle.setAttribute('aria-expanded', String(open));
        toggle.classList.toggle('selected', open);
        root.closest('.window-content').classList.toggle('has-problems', open);
        if (focus) (open ? search : toggle).focus();
    }

    function render() {
        const active = document.activeElement;
        const focusedKey = root.contains(active) && active.dataset.problemKey;
        const query = search.value.trim().toLocaleLowerCase();
        const visible = issues.filter(issue => (!severity.value || kind(issue) === severity.value) &&
            `${issue.filename || ''} ${issue.message}`.toLocaleLowerCase().includes(query));
        results.replaceChildren();
        for (const [index, issue] of visible.entries()) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'problem-row';
            button.dataset.issueIndex = index;
            button.dataset.problemKey = JSON.stringify([issue.filename, issue.lineNumber, issue.type, issue.message]);
            const type = document.createElement('span');
            type.className = 'problem-severity problem-' + kind(issue);
            type.textContent = labels[kind(issue)];
            const location = document.createElement('span');
            location.className = 'problem-location';
            location.textContent = (issue.filename || translate('Story')) + (issue.lineNumber ? ':' + issue.lineNumber : '');
            const message = document.createElement('span');
            message.className = 'problem-message';
            message.textContent = issue.message;
            button.append(type, location, message);
            button.addEventListener('click', () => onSelect(issue));
            results.append(button);
        }
        if (!visible.length) {
            const empty = document.createElement('p');
            empty.className = 'problems-empty';
            empty.textContent = translate(issues.length ? 'No matching problems.' : 'No problems.');
            results.append(empty);
        }
        root.querySelector('.problems-result-count').textContent = `${visible.length} / ${issues.length}`;
        if (focusedKey) {
            const replacement = [...results.querySelectorAll('button')].find(button => button.dataset.problemKey === focusedKey);
            (replacement || search).focus();
        }
    }

    toggle.addEventListener('click', () => { dismissed = !root.hidden; setOpen(root.hidden, root.hidden); });
    root.querySelector('.problems-close').addEventListener('click', () => { dismissed = true; setOpen(false, true); });
    root.addEventListener('keydown', event => {
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); dismissed = true; setOpen(false, true); }
    });
    severity.addEventListener('change', render);
    search.addEventListener('input', render);
    return {
        update(next) {
            issues = next.slice().sort((a, b) => priority[kind(a)] - priority[kind(b)] ||
                (a.filename || '').localeCompare(b.filename || '') || (a.lineNumber || 0) - (b.lineNumber || 0));
            const errors = issues.filter(issue => kind(issue) === 'error').length;
            count.textContent = String(issues.length);
            if (errors && !dismissed) setOpen(true);
            render();
        }
    };
}

exports.createProblemsPanel = createProblemsPanel;
