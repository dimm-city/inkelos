const Settings = require('../projectSettings');
const { buildStoryMap, retargetConnection, addConnection, connectChoice, addKnot, updateTextContent, renameSection, updateImageProperties } = require('./storyMapModel');
const { editDefaults, editParagraph, refreshNarration } = require('./inkNarration');
const { storySettings, editCatalog } = require('./inkStorySettings');

function createStoryMapView({ document, getProject, editor, navigate }) {
    const root = document.querySelector('#story-map-workspace'), source = document.querySelector('#editor');
    const settingsRoot = document.querySelector('#story-settings-workspace'), settingsButton = document.querySelector('#story-settings');
    const { undo, redo } = require('@codemirror/commands');
    const surface = document.querySelector('.window');
    const buttons = [...document.querySelectorAll('[data-author-mode]')];
    let component, project, model = { nodes: [], connections: [] }, positions = {}, selectedId = null;
    let selectedConnection = null, pending = null, error = null, timer, open = false, editing = false, activeText = null, textKey = null;
    let dragRoute, view = Settings.storyMapView({});
    let caret = 0;
    let settingsOpen = false, settingsComponent, webExport = { includeMedia: true, generateNarration: false, zip: false };

    const files = () => project ? [project.mainInk, ...project.files.filter(file => file !== project.mainInk)] : [];
    const canTarget = node => ['Knot', 'Stitch', 'Ending'].includes(node?.kind);
    function displayNodes() {
        const functions = model.nodes.filter(node => node.kind === 'Function');
        const nodes = model.nodes.filter(node => node.kind !== 'Function' && (node.kind !== 'File content' || node.textBlocks.some(block => block.text.trim()) || node.choices.length || model.connections.some(edge => edge.source === node.id))).map(node => ({ ...node, collapsed: view.collapsed.includes(node.id) }));
        if (functions.length) nodes.push({ id: '@functions', kind: 'Functions', title: 'Functions', members: functions, collapsed: !view.functionsExpanded });
        return nodes;
    }
    function displayEdges() {
        const functions = new Set(model.nodes.filter(node => node.kind === 'Function').map(node => node.id));
        return model.connections.filter(edge => !functions.has(edge.source) && !functions.has(edge.target));
    }
    function updateView(patch) {
        return attempt(() => {
            view = { ...view, ...patch };
            const filename = project.mainInk.absolutePath();
            if (filename) Settings.writeStoryMap(filename, positions, view);
        });
    }
    function showSource(node, row = node?.row) {
        if (!node?.file) return;
        show('source'); navigate(node.file, row + 1); editor.focus();
    }
    const choiceKey = choice => choice.source + ':choice:' + model.nodes.find(node => node.id === choice.source).choices.indexOf(choice);
    function choiceRoute(id) {
        const exit = model.connections.find(edge => edge.id === id);
        const choice = model.nodes.flatMap(node => node.choices || []).find(choice => choice.id === (exit?.choiceId || id));
        return { choice, exit };
    }
    function render() {
        if (settingsComponent) {
            const story = storySettings(model.nodes);
            if (story) {
                story.root = { ...story.root, filename: story.root.file.relativePath() };
                const filename = story.root.file.absolutePath?.(), image = story.root.images.background;
                try {
                    if (filename && image) {
                        require('../storyImages').validateImagePath(image);
                        story.imageURL = require('url').pathToFileURL(require('path').join(require('path').dirname(filename), image)).href;
                    }
                } catch { /* Keep invalid source paths editable without loading them. */ }
            }
            settingsComponent.update({ story, error, ...webExport });
        }
        if (!component) return;
        const displayed = displayNodes(), displayedEdges = displayEdges();
        const missing = displayed.some(node => !positions[node.id]);
        if (missing) {
            const arranged = require('./story-map/generated/story-map.cjs').arrangeStoryMap(displayed, displayedEdges);
            for (const node of displayed) if (!positions[node.id]) positions[node.id] = arranged[node.id];
        }
        const connectionsById = new Map(model.connections.map(edge => [edge.id, edge]));
        const nodes = displayed.map(node => ({
            id: node.id, type: 'story', dragHandle: '.story-node-header', position: positions[node.id],
            selected: node.id === selectedId,
            data: { title: node.title, path: node.path, kind: node.kind, excerpt: node.textBlocks?.map(block => block.text).join('\n').trim().slice(0,160), filename: node.file?.relativePath(), virtual: node.virtual, collapsed: node.collapsed,
                canCollapse: ['Knot', 'Stitch', 'Story entry', 'File content', 'Functions'].includes(node.kind), toggle: () => api.toggleNode(node.id),
                members: node.members?.map(member => ({ id: member.id, title: member.title, parameters: member.parameters, filename: member.file.relativePath(), open: () => showSource(member) })),
                routes: (node.choices || []).flatMap(choice => choice.connections.length ? choice.connections.map(id => {
                    const exit = connectionsById.get(id);
                    return { id, side: view.leftChoices.includes(choiceKey(choice)) ? 'left' : 'right', label: choice.label, destination: exit.destination, connectable: true, connect: target => api.route(id, target) };
                }) : [{ id: choice.id, side: view.leftChoices.includes(choiceKey(choice)) ? 'left' : 'right', label: choice.label, connectable: choice.connectable, connect: target => api.route(choice.id, target) }]),
                canTarget: canTarget(node), edit: () => select(node.id, true), connect: () => api.beginConnection(node.id), activate: () => api.activate(node.id) }
        }));
        const edges = displayedEdges.map(connection => ({ id: connection.id, type: 'story', source: connection.source, target: connection.target,
            sourceHandle: connection.choiceId ? encodeURIComponent(connection.id) : 'new',
            label: connection.kind === 'Divert' ? connection.destination : connection.kind + ': ' + connection.destination,
            style: ['dynamic', 'unresolved'].includes(connection.resolution) ? 'stroke-dasharray: 5 4' : undefined,
            selected: selectedConnection?.id === connection.id, data: { connection, inspect: api.inspect } }));
        const selected = model.nodes.find(node => node.id === selectedId);
        component.update({ nodes, edges, documents: files().map(file => file.document.state.doc), selected: selected && { ...selected, filename: selected.file?.relativePath(), connections: model.connections.filter(edge => edge.source === selected.id) }, connection: selectedConnection, pending, error, editing, text: activeText, textKey, caret });
    }
    function refresh() {
        clearTimeout(timer);
        if (!open && !settingsOpen) return;
        const current = getProject();
        if (!current || current.disposed) return;
        try {
            if (current !== project) {
                project = current; selectedId = null; selectedConnection = null; pending = null; positions = {}; view = Settings.storyMapView({});
                const filename = project.mainInk.absolutePath();
                if (filename) { const settings = Settings.read(filename); positions = Settings.storyMap(settings); view = Settings.storyMapView(settings); }
            }
            const previous = model.nodes.find(node => node.id === selectedId);
            model = buildStoryMap(files());
            selectedConnection = selectedConnection && model.connections.find(connection => connection.id === selectedConnection.id);
            if (selectedId && !model.nodes.some(node => node.id === selectedId)) {
                selectedId = model.nodes.find(node => node.file === previous?.file && node.from === previous?.from)?.id || null;
                if (!selectedId) { editing = false; activeText = null; }
            }
            const selected = model.nodes.find(node => node.id === selectedId);
            if (editing && selected?.file && (!activeText || activeText.file !== selected.file || activeText.document !== selected.file.document.state.doc)) {
                // Keep the mounted text editor (and focus) through source history/property edits.
                activeText = selected.textBlocks.find(block => block.from === activeText?.from) || selected.textBlocks[0];
            } else if (editing && activeText) {
                activeText = refreshNarration(activeText, selected.narrationContext, selected.textBlocks[0].ids);
            }
        } catch (failure) { error = failure.message; }
        render();
    }
    function attempt(action) {
        try { error = null; action(); refresh(); return true; }
        catch (failure) { error = failure.message; render(); return false; }
    }
    function select(id, edit = false) {
        const node = model.nodes.find(node => node.id === id);
        if (!node?.file) return;
        selectedId = id; selectedConnection = null; pending = null; error = null; editing = edit;
        activeText = edit ? node.textBlocks[0] : null;
        caret = 0;
        if (activeText) textKey = node.id + ':' + activeText.from;
        navigate(node.file, node.row + 1); render();
        if (edit && activeText?.text.trim()) requestAnimationFrame(() => {
            const writing = root.querySelector('.text-content-editor');
            writing?.scrollIntoView({ block: 'nearest' }); writing?.querySelector('.cm-content')?.focus();
        });
    }
    function focusNode() {
        requestAnimationFrame(() => {
            for (const node of root.querySelectorAll('.svelte-flow__node')) if (node.dataset.id === selectedId) { node.focus(); break; }
        });
    }
    function focusCanvas() { requestAnimationFrame(() => { root.tabIndex = -1; root.focus({ preventScroll: true }); }); }
    function layout(nodes) {
        positions = Object.fromEntries(nodes.map(node => [node.id, { x: node.position.x, y: node.position.y }]));
        attempt(() => {
            const filename = project.mainInk.absolutePath();
            if (!filename) throw new Error('Save the story to remember this map layout.');
            Settings.writeStoryMap(filename, positions, view);
        });
    }
    const api = {
        select, layout,
        storyCatalog: values => attempt(() => editCatalog(model.nodes, values)),
        storyDefaults: values => attempt(() => editDefaults(model.nodes, model.nodes.find(node => node.kind === 'Story entry'), values)),
        storyImages: values => attempt(() => updateImageProperties(files(), model.nodes.find(node => node.kind === 'Story entry'), values)),
        async chooseStoryImage() {
            try { const image = await require('electron').ipcRenderer.invoke('choose-story-image'); if (image) return api.storyImages({ background: image }); }
            catch (failure) { error = failure.message; render(); }
            return false;
        },
        setIncludeMedia: value => require('electron').ipcRenderer.invoke('web-action', 'setIncludeMedia', value),
        setExportOption: value => require('electron').ipcRenderer.invoke('web-action', 'setExportOption', value),
        narrationSettings: () => require('electron').ipcRenderer.invoke('narration-settings'),
        saveNarrationProvider: value => require('electron').ipcRenderer.invoke('narration-provider-save', value),
        setNarrationPolicy: value => require('electron').ipcRenderer.invoke('narration-policy-save', value),
        generateNarration: () => project.generateNarration(),
        narrationSubscribe(listener) {
            const ipc = require('electron').ipcRenderer, callback = (_event, value) => listener(value);
            ipc.on('narration-status', callback); return () => ipc.removeListener('narration-status', callback);
        },
        storyError(message) { error = message; render(); },
        showStorySettings, closeStorySettings,
        toggleNode(id) {
            if (id === '@functions') return updateView({ functionsExpanded: !view.functionsExpanded });
            return updateView({ collapsed: view.collapsed.includes(id) ? view.collapsed.filter(item => item !== id) : [...view.collapsed, id] });
        },
        contextActions({ nodeId, routeId, functionId, edgeId }) {
            if (routeId) {
                const { choice } = choiceRoute(routeId);
                if (!choice) return [];
                const node = model.nodes.find(node => node.id === choice.source);
                return [
                    { label: 'Change destination…', disabled: !choice.connectable && !choice.connections.length, run: () => api.route(routeId) },
                    ...['left', 'right'].map(side => ({ label: 'Connector on ' + side, checked: view.leftChoices.includes(choiceKey(choice)) === (side === 'left'), run: () => updateView({ leftChoices: side === 'left' ? [...new Set([...view.leftChoices, choiceKey(choice)])] : view.leftChoices.filter(id => id !== choiceKey(choice)) }) })),
                    { label: 'Show choice in Source', run: () => showSource(node, choice.row) }
                ];
            }
            if (functionId) return [{ label: 'Show function in Source', run: () => showSource(model.nodes.find(node => node.id === functionId)) }];
            if (edgeId) {
                const edge = model.connections.find(edge => edge.id === edgeId);
                return edge ? [{ label: 'Change destination…', run: () => api.inspect(edgeId) }, { label: 'Show connection in Source', run: () => showSource(model.nodes.find(node => node.id === edge.source), edge.row) }] : [];
            }
            if (nodeId === '@functions') return [{ label: view.functionsExpanded ? 'Collapse functions' : 'Expand functions', run: () => api.toggleNode(nodeId) }];
            const node = model.nodes.find(node => node.id === nodeId);
            if (!node?.file) return [];
            return [
                { label: 'Edit text and properties…', run: () => select(nodeId, true) },
                { label: 'Add choice or divert…', run: () => api.beginConnection(nodeId) },
                { label: (view.collapsed.includes(nodeId) ? 'Expand ' : 'Collapse ') + node.kind.toLowerCase(), run: () => api.toggleNode(nodeId) },
                { label: 'Show in Source', run: () => showSource(node) }
            ];
        },
        activate(id) {
            if (pending || selectedConnection) return api.chooseTarget(id);
            select(id);
        },
        chooseTarget(id) {
            if (!canTarget(model.nodes.find(node => node.id === id))) return attempt(() => { throw new Error('Choose a knot, stitch or ending as the destination.'); });
            if (selectedConnection) return api.retarget(selectedConnection, id);
            if (pending?.choice) return api.connect({ ...pending, targetId: id }, {});
            if (pending) { pending = { ...pending, targetId: id }; error = null; render(); }
        },
        route(handle, target) {
            if (!open) return;
            const captured = dragRoute?.handle === handle ? dragRoute : null;
            const exit = captured ? captured.exit : model.connections.find(edge => edge.id === handle);
            if (exit) { api.inspect(exit.id); if (target) return api.retarget(exit, target); return; }
            const choice = captured ? captured.choice : model.nodes.flatMap(node => node.choices || []).find(choice => choice.id === handle);
            if (!choice?.connectable) return;
            select(choice.source);
            pending = { sourceId: choice.source, choice };
            if (target) return api.connect({ ...pending, targetId: target }, {});
            render();
        },
        startRoute(sourceId, handle) {
            if (dragRoute?.reconnecting) return;
            dragRoute = { sourceId, handle, exit: model.connections.find(edge => edge.id === handle), choice: model.nodes.flatMap(node => node.choices || []).find(choice => choice.id === handle) };
        },
        startReconnect(exit) { dragRoute = { sourceId: exit.source, exit, reconnecting: true }; },
        endRoute(target) {
            // Handles use the library's normal validation. A drop on the rest of
            // a destination card uses the same source edit and gesture snapshot.
            if (open && target && dragRoute && canTarget(model.nodes.find(node => node.id === target))) {
                if (dragRoute.exit) api.retarget(dragRoute.exit, target);
                else if (dragRoute.choice) api.route(dragRoute.handle, target);
                else api.beginConnection(dragRoute.sourceId, target);
            }
            dragRoute = null;
        },
        selectText(from) {
            activeText = model.nodes.find(node => node.id === selectedId).textBlocks.find(block => block.from === from);
            caret = 0; textKey = selectedId + ':' + from; render();
        },
        textCaret(position) { if (caret !== position) { caret = position; render(); } },
        narrationDefaults(values) {
            return attempt(() => editDefaults(model.nodes, model.nodes.find(node => node.id === selectedId), values));
        },
        paragraphNarration(block, index, values) {
            return attempt(() => editParagraph(model.nodes, block, index, values));
        },
        editText(block, value) {
            let updated;
            return attempt(() => { updated = updateTextContent(files(), block, value); activeText = updated; }) ? updated : null;
        },
        history(direction) {
            const file = model.nodes.find(node => node.id === selectedId)?.file || project?.activeInkFile;
            if (!file) return false;
            const changed = (direction === 'undo' ? undo : redo)({ state: file.document.state, dispatch: transaction => file.document.dispatch(transaction) });
            activeText = null; refresh(); return changed;
        },
        rename(name) {
            return attempt(() => { selectedId = renameSection(files(), model.nodes.find(node => node.id === selectedId), name); activeText = null; });
        },
        images(values) {
            return attempt(() => updateImageProperties(files(), model.nodes.find(node => node.id === selectedId), values));
        },
        async chooseImage(key) {
            const node = model.nodes.find(node => node.id === selectedId);
            try {
                const relative = await require('electron').ipcRenderer.invoke('choose-story-image');
                if (relative) return attempt(() => updateImageProperties(files(), node, { [key]: relative }));
            } catch (failure) { error = failure.message; render(); }
            return false;
        },
        closeEditor() {
            editing = false; pending = null; render();
            focusNode();
        },
        inspect(id) {
            const connection = model.connections.find(connection => connection.id === id);
            if (!connection) return;
            select(connection.source); selectedConnection = connection;
            navigate(connection.file, connection.row + 1); render();
        },
        retarget(connection, target) {
            const changed = attempt(() => { retargetConnection(files(), connection, target); selectedConnection = null; });
            if (changed) focusCanvas();
            return changed;
        },
        beginConnection(sourceId, targetId) {
            select(sourceId); pending = { sourceId, targetId }; render();
        },
        connect(connection, value) {
            const changed = attempt(() => {
                if (connection.choice) connectChoice(files(), connection.choice, connection.targetId);
                else addConnection(files(), connection.sourceId, connection.targetId, value);
                pending = null;
            });
            if (changed) focusCanvas();
            return changed;
        },
        cancelConnection() { pending = null; selectedConnection = null; error = null; render(); focusCanvas(); },
        clearSelection() { selectedId = null; pending = null; selectedConnection = null; error = null; render(); focusCanvas(); },
        addKnot(name) { return attempt(() => { const id = addKnot(files(), name); model = buildStoryMap(files()); select(id, true); }); },
        arrange() { const displayed = displayNodes(); positions = require('./story-map/generated/story-map.cjs').arrangeStoryMap(displayed, displayEdges()); render(); layout(displayed.map(node => ({ id: node.id, position: positions[node.id] }))); }
    };
    function show(mode) {
        closeStorySettings();
        open = mode === 'map'; surface.classList.toggle('story-map-open', open);
        root.hidden = !open; source.hidden = open; editing = false; activeText = null; pending = null; selectedConnection = null; error = null; dragRoute = null;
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
    function showStorySettings() {
        settingsOpen = true; source.hidden = true; root.hidden = true; settingsRoot.hidden = false;
        settingsButton.setAttribute('aria-pressed', 'true');
        for (const button of buttons) button.setAttribute('aria-pressed', 'false');
        if (!settingsComponent) settingsComponent = require('./story-map/generated/story-map.cjs').mountStorySettings(settingsRoot, api);
        refresh();
        requestAnimationFrame(() => settingsRoot.querySelector('button')?.focus());
    }
    function closeStorySettings() {
        if (!settingsOpen) return;
        settingsOpen = false; settingsRoot.hidden = true; source.hidden = open; root.hidden = !open;
        settingsButton.setAttribute('aria-pressed', 'false');
        for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.authorMode === (open ? 'map' : 'source')));
        if (!open) { editor.resize(); editor.focus(); } else focusCanvas();
    }
    settingsButton.addEventListener('click', showStorySettings);
    const listeners = buttons.map(button => {
        const listener = () => show(button.dataset.authorMode);
        button.addEventListener('click', listener); return () => button.removeEventListener('click', listener);
    });
    function keydown(event) {
        if (event.key === 'Escape' && (pending || selectedConnection)) { api.cancelConnection(); event.preventDefault(); event.stopPropagation(); }
        else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z' && !event.target.closest('input,textarea,select,[contenteditable]')) {
            if (api.history(event.shiftKey ? 'redo' : 'undo')) { event.preventDefault(); event.stopPropagation(); }
        }
    }
    root.addEventListener('keydown', keydown);
    return {
        setWebExport(state) {
            webExport = { includeMedia: state.includeMedia ?? true, generateNarration: state.generateNarration ?? false, zip: state.zip ?? false };
            render();
        },
        closeStorySettings,
        refresh: () => { clearTimeout(timer); if (open || settingsOpen) timer = setTimeout(refresh, 200); },
        dispose() { clearTimeout(timer); settingsButton.removeEventListener('click', showStorySettings); root.removeEventListener('keydown', keydown); for (const stop of listeners) stop(); component?.dispose(); settingsComponent?.dispose(); source.hidden = false; }
    };
}
module.exports = { createStoryMapView };
