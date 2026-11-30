const { identifier } = require('./inkIdentifiers');
const { isolateHistory } = require('@codemirror/commands');
const { validateImagePath } = require('../storyImages');
const nodeId = (file, path) => encodeURIComponent(file.relativePath()) + '#' + encodeURIComponent(path);

// A source projection, not another Ink parser. Reuse the same tokenizer and
// scoped symbols as navigation/completion; every editable edge retains its range.
function buildStoryMap(files) {
    const nodes = [], connections = [], targets = new Map();
    const byFile = new Map();
    for (const file of files) {
        const doc = file.document.state.doc;
        const flows = [{ id: nodeId(file, ''), file, path: '', kind: file === files[0] ? 'Story entry' : 'File content', row: 0, from: 0, bodyFrom: 0, title: file.relativePath(), parameters: '' }];
        function visit(symbols, owner) {
            for (const symbol of Object.values(symbols || {})) {
                let current = owner;
                if (['Knot', 'Stitch'].includes(symbol.flowType?.name)) {
                    const line = doc.line(symbol.row + 1);
                    current = { id: nodeId(file, symbol.path), file, path: symbol.path,
                        kind: symbol.isfunc ? 'Function' : symbol.flowType.name, row: symbol.row,
                        nameFrom: line.from + symbol.column, from: line.from, bodyFrom: Math.min(line.to + 1, doc.length), title: symbol.name,
                        parameters: line.text.slice(symbol.column + symbol.name.length).match(/^\s*(\([^)]*\))/)?.[1] || '' };
                    flows.push(current);
                }
                if (!targets.has(symbol.path)) targets.set(symbol.path, []);
                targets.get(symbol.path).push({ symbol, node: current });
                visit(symbol.innerSymbols, current);
            }
        }
        visit(file.symbols.getSymbols(), flows[0]);
        flows.sort((a, b) => a.from - b.from || (a.path ? 1 : -1));
        for (let i = 0; i < flows.length; i++) {
            const flow = flows[i]; flow.to = flows[i + 1]?.from ?? doc.length;
            flow.excerpt = doc.sliceString(flow.bodyFrom, flow.to).trim().slice(0, 160);
            nodes.push(flow);
        }
        byFile.set(file, flows);
    }
    for (const file of files) {
        const doc = file.document.state.doc, flows = byFile.get(file);
        const tokens = [...file.inkMode.tokens(doc.toString())];
        const rows = new Map();
        for (const token of tokens) {
            if (!rows.has(token.row)) rows.set(token.row, []);
            rows.get(token.row).push(token);
        }
        for (const flow of flows) {
            flow.textBlocks = []; flow.choices = []; flow.document = doc;
            flow.images = Object.fromEntries(leadingTags(flow, rows).filter(tag => ['background', 'image', 'alt', 'scene_description'].includes(tag.key)).map(tag => [tag.key, tag.value]));
        }
        // Choices are ports within their owning knot/stitch, not separate graph nodes.
        // The existing tokenizer supplies weave markers; indentation has no semantic role.
        const choiceAtRow = new Map(), stack = [];
        let owner;
        function finish(depth, to) {
            while (stack.length && stack.at(-1).depth >= depth) stack.pop().to = to;
        }
        for (let row = 0; row < doc.lines; row++) {
            const line = doc.line(row + 1), rowTokens = rows.get(row) || [];
            const flow = flows.findLast(flow => flow.from <= line.from);
            if (owner !== flow) { finish(0, line.from); owner = flow; }
            const marker = rowTokens.find(token => ['choice.bullets', 'gather.bullets'].includes(token.type));
            if (marker) {
                const depth = marker.value.replace(/\s/g, '').length;
                finish(depth, line.from);
                if (stack.length) stack.at(-1).connectable = false;
                if (marker.type === 'choice.bullets') {
                    const open = rowTokens.find(token => token.type === 'choice.weaveBracket' && token.value === '[');
                    const close = rowTokens.find(token => token.type === 'choice.weaveBracket' && token.value.trim() === ']');
                    const stop = rowTokens.find(token => /^(divert\.|tag|punctuation\.definition\.comment)/.test(token.type));
                    const labelEnd = rowTokens.filter(token => token.type === 'choice.label').at(-1)?.end || marker.end;
                    const label = open && close
                        ? rowTokens.filter(token => token.type === 'choice' && token.end <= open.start).map(token => token.value).join('').trimStart() + line.text.slice(open.end, close.start)
                        : line.text.slice(labelEnd, stop?.start ?? line.length).trim();
                    const choice = { id: file.relativePath() + ':choice:' + line.from, file, document: doc, source: flow.id,
                        from: line.from, to: flow.to, row, depth, label: label || 'Fallback choice', connections: [], connectable: true };
                    flow.choices.push(choice); stack.push(choice);
                }
            } else if (stack.length && rowTokens.some(token => token.type.startsWith('logic'))) stack.at(-1).connectable = false;
            if (stack.length) {
                choiceAtRow.set(row, stack.at(-1));
                if (rowTokens.some(token => token.type.startsWith('divert.'))) stack.at(-1).connectable = false;
            }
        }
        finish(0, doc.length);
        for (let row = 0; row < doc.lines; row++) {
            const line = doc.line(row + 1), rowTokens = rows.get(row) || [];
            const first = rowTokens.find(token => token.value.trim());
            if (!first || !['text', 'escape', 'glue'].includes(first.type)) continue;
            const flow = flows.findLast(flow => flow.from <= line.from);
            const stop = rowTokens.find(token => /^(divert\.|tag|punctuation\.definition\.comment)/.test(token.type));
            const from = line.from + line.text.search(/\S/);
            const to = line.from + line.text.slice(0, stop ? stop.start : line.text.length).trimEnd().length;
            if (to <= from) continue;
            const last = flow.textBlocks.at(-1);
            if (last && !doc.sliceString(last.to, from).trim()) { last.to = to; last.text = doc.sliceString(last.from, to); }
            else flow.textBlocks.push({ file, document: doc, from, to, text: doc.sliceString(from, to) });
        }
        for (const flow of flows) if (!flow.textBlocks.length) flow.textBlocks.push({ file, document: doc, from: flow.bodyFrom, to: flow.bodyFrom, text: '', insertBeforeStructure: true });
        for (let i = 0; i < tokens.length; i++) {
            const token = tokens[i];
            if (!['divert.target', 'divert.to-special'].includes(token.type)) continue;
            let previous = i - 1;
            while (previous >= 0 && tokens[previous].type === 'divert') previous--;
            const operator = tokens[previous];
            if (!operator || operator.row !== token.row || !['divert.operator', 'divert.to-tunnel'].includes(operator.type)) continue;
            const line = doc.line(token.row + 1), destination = token.value.trim();
            const source = flows.findLast(flow => flow.from <= line.from) || flows[0];
            const scope = file.symbols.symbolAtPos({ row: token.row, column: token.start });
            const scopes = [];
            for (let path = scope?.path || ''; ; path = path.includes('.') ? path.slice(0, path.lastIndexOf('.')) : '') {
                scopes.push(path); if (!path) break;
            }
            let resolved = [];
            for (const prefix of scopes) {
                const found = targets.get(prefix ? prefix + '.' + destination : destination);
                if (found?.length) { resolved = found; break; }
            }
            const dynamic = files.some(candidate => candidate.symbols.getCompletionSymbols().some(symbol => symbol.label === destination &&
                symbol.isTarget && !symbol.flow && (!symbol.local || (candidate === file && scopes.includes(symbol.scope)))));
            let target = !dynamic && resolved.length === 1 ? resolved[0].node.id : null;
            const resolution = ['END', 'DONE'].includes(destination) ? 'ending' : dynamic ? 'dynamic' : target ? 'resolved' : 'unresolved';
            if (!target) {
                target = resolution === 'ending' ? 'ending:' + destination : source.id + ':' + resolution + ':' + destination;
                if (!nodes.some(node => node.id === target)) nodes.push({ id: target, path: destination, title: destination,
                    kind: resolution === 'ending' ? 'Ending' : resolution === 'dynamic' ? 'Dynamic target' : 'Unresolved target', excerpt: '', virtual: true });
            }
            const tail = line.text.slice(token.end).split('//')[0].trimEnd();
            const kind = operator.value === '<-' ? 'Thread' : operator.value === '->->' ? 'Tunnel return' : /->$/.test(tail) ? 'Tunnel' : 'Divert';
            const from = line.from + token.start + token.value.indexOf(destination);
            const choice = choiceAtRow.get(token.row), id = file.relativePath() + ':' + from;
            if (choice) choice.connections.push(id);
            connections.push({ id, file, document: doc, source: source.id, target, destination, choiceId: choice?.id,
                from, to: from + destination.length, operatorFrom: line.from + operator.start, row: token.row, kind, resolution,
                statement: line.text.trim(), resolvedPath: resolved.length === 1 ? resolved[0].symbol.path : null, scope: scope?.path || '' });
        }
    }
    return { nodes: nodes.filter(node => node.kind !== 'File content' || node.excerpt || connections.some(edge => edge.source === node.id)), connections };
}

function connectChoice(files, choice, targetId) {
    if (!files.includes(choice.file) || choice.document !== choice.file.document.state.doc) throw new Error('This choice changed in source. Select it again.');
    if (!choice.connectable || choice.connections.length) throw new Error('Reconnect a specific exit, or edit this choice weave in Source.');
    const target = targetPath(buildStoryMap(files), targetId);
    if (target.parameters && target.parameters !== '()') throw new Error('This destination takes parameters. Add its arguments in Ink source.');
    const doc = choice.document, from = choice.to;
    const prefix = from > 0 && doc.sliceString(from - 1, from) !== '\n' ? '\n' : '';
    choice.file.document.dispatch({ changes: { from, insert: prefix + '    '.repeat(choice.depth) + '-> ' + target.path + '\n' }, annotations: isolateHistory.of('full') });
}

function targetPath(graph, id) {
    const target = graph.nodes.find(node => node.id === id);
    if (!target || ['Function', 'Story entry', 'File content', 'Unresolved target', 'Dynamic target'].includes(target.kind)) {
        throw new Error('Choose a knot, stitch or ending as the destination.');
    }
    return target;
}

function retargetConnection(files, connection, targetId) {
    if (!files.includes(connection.file) || connection.file.document.state.doc !== connection.document || connection.file.document.state.doc.sliceString(connection.from, connection.to) !== connection.destination) {
        throw new Error('This connection changed in source. Select it again before editing.');
    }
    const graph = buildStoryMap(files), target = targetPath(graph, targetId);
    // Existing arguments and tunnel/thread syntax stay in the source. The Ink
    // compiler remains responsible for arity and other language diagnostics.
    if (target.path === connection.destination) return;
    connection.file.document.dispatch({ changes: { from: connection.from, to: connection.to, insert: target.path },
        annotations: isolateHistory.of('full') });
}

function addConnection(files, sourceId, targetId, { kind, text = '' }) {
    const graph = buildStoryMap(files), source = graph.nodes.find(node => node.id === sourceId);
    const target = targetPath(graph, targetId);
    if (!source?.file || source.kind === 'Function') throw new Error('Choose a story section as the source.');
    if (target.parameters && target.parameters !== '()') throw new Error('This destination takes parameters. Add its arguments in Ink source.');
    if (!['choice', 'divert'].includes(kind)) throw new Error('Choose Choice or Divert.');
    if (kind === 'choice' && (!text.trim() || /[\r\n]/.test(text))) throw new Error('Enter choice text on a single line.');
    const doc = source.file.document.state.doc;
    let from = source.to;
    // A simple section's final END/DONE is replaced by its new transition. In
    // an existing weave, append a sibling choice and preserve earlier branches.
    const body = doc.sliceString(source.bodyFrom, source.to);
    const hasChoices = [...source.file.inkMode.tokens(body)].some(token => token.type === 'choice.bullets');
    if (hasChoices && kind === 'divert') throw new Error('This section has choices. Reconnect a specific transition, or edit the weave in Source.');
    let comment = '';
    if (!hasChoices) {
        const exit = graph.connections.findLast(edge => edge.source === sourceId);
        if (exit) {
            const line = doc.line(exit.row + 1);
            const standalone = exit.kind === 'Divert' && !doc.sliceString(line.from, exit.operatorFrom).trim()
                && !doc.sliceString(line.to, source.to).trim();
            if (!standalone) throw new Error('This section already has a transition. Edit its flow in Ink source.');
            if (kind === 'divert') return retargetConnection(files, exit, targetId);
            if (!['END', 'DONE'].includes(exit.destination)) throw new Error('This section already has a transition. Edit it, or add its choices in Ink source.');
            const note = [...source.file.inkMode.tokens(doc.toString())].find(token => token.row === exit.row && token.start > exit.to - line.from && token.type.includes('comment'));
            if (note) comment = line.text.slice(note.start) + '\n';
            from = line.from;
        }
    }
    const escaped = text.trim().replace(/[\\\[\]{}#]/g, '\\$&');
    const insert = (from > 0 && doc.sliceString(from - 1, from) !== '\n' ? '\n' : '') +
        comment + (kind === 'choice' ? `* [${escaped}]\n    -> ${target.path}\n` : `-> ${target.path}\n`);
    source.file.document.dispatch({ changes: { from, to: source.to, insert }, annotations: isolateHistory.of('full') });
}

function addKnot(files, name) {
    if (!new RegExp('^' + identifier + '$').test(name)) throw new Error('Use a valid Ink name without spaces.');
    if (buildStoryMap(files).nodes.some(node => node.path === name)) throw new Error('That knot already exists.');
    const file = files[0], from = file.document.state.doc.length;
    file.document.dispatch({ changes: { from, insert: `\n=== ${name} ===\nWrite your story here.\n-> END\n` }, annotations: isolateHistory.of('full') });
    return nodeId(file, name);
}

function updateTextContent(files, block, text) {
    if (!files.includes(block.file) || block.document !== block.file.document.state.doc) throw new Error('This text changed in source. Select its content again.');
    for (const token of block.file.inkMode.tokens(text)) {
        if (/^(flow\.|choice\.bullets|gather\.bullets|divert\.|logic\.tilda|var-decl|list-decl|include|tag|todo|punctuation\.definition\.comment)/.test(token.type)) {
            throw new Error('Use the properties forms or Source to edit story structure.');
        }
    }
    if (text === block.text) return block;
    const suffix = block.insertBeforeStructure && text ? '\n' : '';
    const prefix = block.insertBeforeStructure && block.from > 0 && block.document.sliceString(block.from - 1, block.from) !== '\n' ? '\n' : '';
    block.file.document.dispatch({ changes: { from: block.from, to: block.to, insert: prefix + text + suffix } });
    return { ...block, document: block.file.document.state.doc, from: block.from + prefix.length, to: block.from + prefix.length + text.length, text, insertBeforeStructure: false };
}

function renameSection(files, node, name) {
    if (!['Knot', 'Stitch'].includes(node.kind) || node.document !== node.file.document.state.doc) throw new Error('Select this section again before renaming it.');
    if (!new RegExp('^' + identifier + '$').test(name)) throw new Error('Use a valid Ink name without spaces.');
    if (name === node.title) return node.id;
    const parent = node.path.includes('.') ? node.path.slice(0, node.path.lastIndexOf('.') + 1) : '';
    const nextPath = parent + name, graph = buildStoryMap(files);
    if (graph.nodes.some(candidate => candidate.path === nextPath)) throw new Error('That section already exists.');
    for (const file of files) for (const token of file.inkMode.tokens(file.document.state.doc.toString())) {
        if (/^(logic|var-decl|tag)/.test(token.type) && token.value.includes(node.title)) throw new Error('This name is also used in logic or metadata. Rename it in Source.');
    }
    const references = graph.connections.filter(edge => edge.resolvedPath === node.path || edge.resolvedPath?.startsWith(node.path + '.'));
    if (references.some(edge => edge.file !== node.file)) throw new Error('Rename cross-file references in Source.');
    const changes = [{ from: node.nameFrom, to: node.nameFrom + node.title.length, insert: name }];
    for (const edge of references) changes.push({ from: edge.from, to: edge.to, insert: nextPath + edge.resolvedPath.slice(node.path.length) });
    node.file.document.dispatch({ changes, annotations: isolateHistory.of('full') });
    return nodeId(node.file, nextPath);
}

function leadingTags(node, rows) {
    const doc = node.document, tags = [];
    if (!rows) {
        rows = new Map();
        for (const token of node.file.inkMode.tokens(doc.toString())) {
            if (!rows.has(token.row)) rows.set(token.row, []);
            rows.get(token.row).push(token);
        }
    }
    for (let row = doc.lineAt(node.bodyFrom).number; row <= doc.lines; row++) {
        const line = doc.line(row);
        if (line.from >= node.to) break;
        const current = (rows.get(row - 1) || []).filter(token => token.value.trim());
        if (!current.length || current.every(token => token.type.includes('comment'))) continue;
        if (current[0].type !== 'tag' || line.text.slice(0, current[0].start).trim()) break;
        const starts = []; let end = line.text.length;
        for (let i = current[0].start; i < line.text.length; i++) {
            if (line.text[i] === '\\') { i++; continue; }
            if (line.text.slice(i, i + 2) === '//') { end = i; break; }
            if (line.text[i] === '#') starts.push(i);
        }
        for (let i = 0; i < starts.length; i++) {
            const stop = starts[i + 1] ?? end;
            const match = line.text.slice(starts[i], stop).match(/^#\s*(\w+)\s*:\s*(.*)$/);
            const wholeLine = starts.length === 1 && end === line.text.length;
            if (match) tags.push({ key: match[1].toLowerCase(), value: match[2].trim().replace(/\\([\\#{}\[\]\/])/g, '$1'),
                from: wholeLine ? line.from : line.from + starts[i], to: wholeLine ? Math.min(line.to + 1, doc.length) : line.from + stop });
        }
    }
    return tags;
}

function updateImageProperties(files, node, values) {
    if (!node?.file || !files.includes(node.file) || node.document !== node.file.document.state.doc) throw new Error('This section changed in source. Select it again.');
    if (node.kind === 'Function') throw new Error('Functions do not display story images.');
    const current = leadingTags(node), changes = [], insert = [];
    for (const [key, value] of Object.entries(values)) {
        if (!['background', 'image', 'alt', 'scene_description'].includes(key) || (key === 'background' && node.kind !== 'Story entry')) throw new Error('Select the story entry to set its background image.');
        if (typeof value !== 'string' || /[\r\n]/.test(value)) throw new Error('Enter image properties on one line.');
        if (['background', 'image'].includes(key) && value) validateImagePath(value);
        const existing = current.filter(tag => tag.key === key);
        const escaped = value.replace(/[\\#{}\[\]]/g, '\\$&').replace(/\/\//g, '\\/\\/');
        const text = '# ' + (['image', 'alt'].includes(key) ? key.toUpperCase() : key) + ': ' + escaped + '\n';
        if (existing.length === 1 && existing[0].value === value) continue;
        if (existing.length) existing.forEach((tag, index) => changes.push({ from: tag.from, to: tag.to, insert: index ? '' : text }));
        else insert.push(text);
    }
    if (insert.length) changes.push({ from: node.bodyFrom, insert: (node.bodyFrom && node.document.sliceString(node.bodyFrom - 1, node.bodyFrom) !== '\n' ? '\n' : '') + insert.join('') });
    if (changes.length) node.file.document.dispatch({ changes, annotations: isolateHistory.of('full') });
}

module.exports = { buildStoryMap, retargetConnection, addConnection, connectChoice, addKnot, updateTextContent, renameSection, updateImageProperties };
