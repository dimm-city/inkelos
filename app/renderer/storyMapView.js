const Settings = require('../projectSettings');
const { buildStoryMap, retargetConnection, addConnection, addKnot, updateTextContent, renameSection } = require('./storyMapModel');

function createStoryMapView({ document, getProject, editor, navigate }) {
    const root = document.querySelector('#story-map-workspace'), source = document.querySelector('#editor');
    const { undo, redo } = require('@codemirror/commands');
    const surface = document.querySelector('.window');
    const buttons = [...document.querySelectorAll('[data-author-mode]')];
    let component, project, model = { nodes: [], connections: [] }, positions = {}, selectedId = null;
    let selectedConnection = null, pending = null, error = null, timer, open = false, editing = false, activeText = null, textKey = null;

    const files = () => project ? [project.mainInk, ...project.files.filter(file => file !== project.mainInk)] : [];
    function render() {
        if (!component) return;
        const missing = model.nodes.some(node => !positions[node.id]);
        if (missing) {
            const arranged = require('./story-map/generated/story-map.cjs').arrangeStoryMap(model.nodes, model.connections);
            for (const node of model.nodes) if (!positions[node.id]) positions[node.id] = arranged[node.id];
        }
        const nodes = model.nodes.map(node => ({
            id: node.id, type: 'story', dragHandle: '.story-node-header', position: positions[node.id],
            selected: node.id === selectedId,
            data: { title: node.title, path: node.path, kind: node.kind, excerpt: node.excerpt, filename: node.file?.relativePath(), virtual: node.virtual }
        }));
        const edges = model.connections.map(connection => ({ id: connection.id, type: 'story', source: connection.source, target: connection.target,
            label: connection.kind === 'Divert' ? connection.destination : connection.kind + ': ' + connection.destination,
            style: ['dynamic', 'unresolved'].includes(connection.resolution) ? 'stroke-dasharray: 5 4' : undefined,
            selected: selectedConnection?.id === connection.id, data: { connection, inspect: api.inspect } }));
        const selected = model.nodes.find(node => node.id === selectedId);
        component.update({ nodes, edges, selected: selected && { ...selected, filename: selected.file?.relativePath(), connections: model.connections.filter(edge => edge.source === selected.id) }, connection: selectedConnection, pending, error, editing, text: activeText, textKey });
    }
    function refresh() {
        clearTimeout(timer);
        if (!open) return;
        const current = getProject();
        if (!current || current.disposed) return;
        try {
            if (current !== project) {
                project = current; selectedId = null; selectedConnection = null; pending = null; positions = {};
                const filename = project.mainInk.absolutePath();
                if (filename) positions = Settings.storyMap(Settings.read(filename));
            }
            const previous = model.nodes.find(node => node.id === selectedId);
            model = buildStoryMap(files());
            selectedConnection = selectedConnection && model.connections.find(connection => connection.id === selectedConnection.id);
            if (selectedId && !model.nodes.some(node => node.id === selectedId)) {
                selectedId = model.nodes.find(node => node.file === previous?.file && node.from === previous?.from)?.id || null;
                if (!selectedId) { editing = false; activeText = null; }
            }
            const selected = model.nodes.find(node => node.id === selectedId);
            if (selected && (!activeText || activeText.file !== selected.file || activeText.document !== selected.file.document.state.doc)) {
                // Keep the mounted text editor (and focus) through source history/property edits.
                activeText = selected.textBlocks.find(block => block.from === activeText?.from) || selected.textBlocks[0];
            }
        } catch (failure) { error = failure.message; }
        render();
    }
    function attempt(action) {
        try { error = null; action(); refresh(); return true; }
        catch (failure) { error = failure.message; render(); return false; }
    }
    function select(id) {
        const node = model.nodes.find(node => node.id === id);
        if (!node?.file) return;
        selectedId = id; selectedConnection = null; pending = null; editing = true; activeText = node.textBlocks[0]; textKey = node.id + ':' + activeText.from;
        navigate(node.file, node.row + 1); render();
    }
    function layout(nodes) {
        positions = Object.fromEntries(nodes.map(node => [node.id, { x: node.position.x, y: node.position.y }]));
        attempt(() => {
            const filename = project.mainInk.absolutePath();
            if (!filename) throw new Error('Save the story to remember this map layout.');
            Settings.writeStoryMap(filename, positions);
        });
    }
    const api = {
        select, layout,
        selectText(from) {
            activeText = model.nodes.find(node => node.id === selectedId).textBlocks.find(block => block.from === from);
            textKey = selectedId + ':' + from; render();
        },
        editText(block, value) {
            let updated;
            return attempt(() => { updated = updateTextContent(files(), block, value); activeText = updated; }) ? updated : null;
        },
        history(direction) {
            const file = model.nodes.find(node => node.id === selectedId)?.file;
            if (!file) return false;
            const changed = (direction === 'undo' ? undo : redo)({ state: file.document.state, dispatch: transaction => file.document.dispatch(transaction) });
            activeText = null; refresh(); return changed;
        },
        rename(name) {
            return attempt(() => { selectedId = renameSection(files(), model.nodes.find(node => node.id === selectedId), name); activeText = null; });
        },
        closeEditor() {
            editing = false; pending = null; render();
            requestAnimationFrame(() => {
                for (const node of root.querySelectorAll('.svelte-flow__node')) if (node.dataset.id === selectedId) { node.focus(); break; }
            });
        },
        inspect(id) {
            const connection = model.connections.find(connection => connection.id === id);
            if (!connection) return;
            select(connection.source); selectedConnection = connection;
            navigate(connection.file, connection.row + 1); render();
        },
        retarget(connection, target) { attempt(() => retargetConnection(files(), connection, target)); },
        beginConnection(sourceId, targetId) {
            const target = model.nodes.find(node => node.id === targetId) || model.nodes.find(node => !node.virtual && node.kind === 'Knot' && node.id !== sourceId);
            targetId = target?.id;
            select(sourceId); pending = { sourceId, targetId, title: target?.path || target?.title }; render();
        },
        connect(connection, value) { attempt(() => { addConnection(files(), connection.sourceId, connection.targetId, value); pending = null; }); },
        cancelConnection() { pending = null; error = null; render(); },
        addKnot(name) { return attempt(() => { const id = addKnot(files(), name); model = buildStoryMap(files()); select(id); }); },
        arrange() { positions = require('./story-map/generated/story-map.cjs').arrangeStoryMap(model.nodes, model.connections); render(); layout(model.nodes.map(node => ({ id: node.id, position: positions[node.id] }))); }
    };
    function show(mode) {
        open = mode === 'map'; surface.classList.toggle('story-map-open', open);
        root.hidden = !open; source.hidden = open; editing = false; activeText = null;
        for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.authorMode === mode));
        if (open) {
            if (!component) component = require('./story-map/generated/story-map.cjs').mountStoryMap(root, api);
            refresh();
            if (!selectedId) {
                const active = model.nodes.findLast(node => node.file === project.activeInkFile && node.row <= editor.getCurrentCursorPos().row);
                selectedId = active?.id || model.nodes[0]?.id; render();
            }
        } else { editor.focus(); }
        requestAnimationFrame(() => editor.resize());
    }
    const listeners = buttons.map(button => {
        const listener = () => show(button.dataset.authorMode);
        button.addEventListener('click', listener); return () => button.removeEventListener('click', listener);
    });
    return {
        refresh: () => { clearTimeout(timer); if (open) timer = setTimeout(refresh, 200); },
        dispose() { clearTimeout(timer); for (const stop of listeners) stop(); component?.dispose(); source.hidden = false; }
    };
}
module.exports = { createStoryMapView };
