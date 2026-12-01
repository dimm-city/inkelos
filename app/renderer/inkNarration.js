const { randomUUID } = require('crypto');
const { ChangeSet, Text } = require('@codemirror/state');
const { isolateHistory } = require('@codemirror/commands');
const { leadingTags } = require('./inkSourceTags');
const { catalog, validateCatalog, resolve } = require('../narrationMetadata');
const keys = ['speaker', 'voice', 'narration'];
const escape = value => value.replace(/[\\#{}\[\]]/g, '\\$&').replace(/\/\//g, '\\/\\/');
function validate(values) {
    if (values.narration != null && values.narration !== 'dynamic') throw new Error('Narration mode must be dynamic or inherited.');
    for (const [key, value] of Object.entries(values)) {
        if (!keys.includes(key) || (value !== null && (typeof value !== 'string' || /[\r\n\0]/.test(value)))) throw new Error('Enter speaker and voice values on a single line.');
    }
}
function inline(suffix) {
    const offsets = []; let end = suffix.length;
    for (let i = 0; i < suffix.length; i++) {
        if (suffix[i] === '\\') { i++; continue; }
        if (suffix.slice(i, i + 2) === '//') { end = i; break; }
        if (suffix[i] === '#') offsets.push(i);
    }
    const tags = offsets.map((from, i) => {
        const raw = suffix.slice(from, offsets[i + 1] ?? end).trim();
        const match = raw.match(/^#\s*(\w+)\s*:\s*(.*)$/);
        return { raw, key: match?.[1].toLowerCase(), value: match?.[2].trim().replace(/\\([\\#{}\[\]\/])/g, '$1') };
    });
    return { tags, comment: suffix.slice(end) };
}
function suffixWith(suffix, values) {
    const parsed = inline(suffix);
    const tags = parsed.tags.filter(tag => !Object.hasOwn(values, tag.key)).map(tag => tag.raw);
    for (const [key, value] of Object.entries(values)) if (value !== null && value !== '') tags.push('# ' + key + ': ' + escape(value));
    return (tags.length ? ' ' + tags.join(' ') : '') + (parsed.comment ? ' ' + parsed.comment : '');
}
function metadata(suffix) { return Object.fromEntries(inline(suffix).tags.filter(tag => tag.key).map(tag => [tag.key, tag.value])); }
function uniqueId(ids) {
    let id; do { id = 'line_' + randomUUID().replace(/-/g, '').slice(0, 12); } while (ids.has(id));
    ids.add(id); return id;
}

// A block projects prose into CodeMirror while keeping each source line's tags
// and comments out of the writing surface. Ink structure still separates blocks.
function appendText(node, { file, document, from, to, line }) {
    let block = node.textBlocks.at(-1);
    if (!block || document.sliceString(block.to, line.from).trim()) {
        block = { file, document, from, to: line.to, text: '', rows: [], nodeId: node.id };
        node.textBlocks.push(block);
    } else {
        for (let row = document.lineAt(block.to).number + 1; row < line.number; row++) {
            const blank = document.line(row); block.rows.push({ text: blank.text, suffix: '', sourceFrom: blank.from, sourceTo: blank.to });
        }
        from = line.from;
    }
    block.rows.push({ text: document.sliceString(from, to), suffix: document.sliceString(to, line.to), sourceFrom: from, sourceTo: to });
    block.to = line.to; block.text = block.rows.map(row => row.text).join('\n');
}
function annotateNarration(nodes) {
    const real = nodes.filter(node => node.file), ids = new Set(), speakers = new Set(['Narrator']), voices = new Set();
    for (const node of real) node.ownNarration = Object.fromEntries(node.tags.filter(tag => keys.includes(tag.key) && tag.value).map(tag => [tag.key, tag.value]));
    const story = real[0]?.ownNarration || {};
    const saved = catalog((real[0]?.tags || []).map(tag => tag.key + ': ' + tag.value));
    for (const voice of saved.voices) voices.add(voice);
    for (const character of saved.characters) { speakers.add(character.name); if (character.voice) voices.add(character.voice); }
    for (const node of real) {
        const parent = node.path.includes('.') ? real.find(candidate => candidate.file === node.file && candidate.path === node.path.slice(0, node.path.lastIndexOf('.'))) : null;
        node.inheritedContext = parent?.narrationContext || { speaker: story.speaker || 'Narrator', storyVoice: story.voice || '', sectionVoice: '', characters: saved.characters };
        if (node === real[0]) node.inheritedContext = { speaker: 'Narrator', storyVoice: '', sectionVoice: '', characters: saved.characters };
        node.inheritedNarration = resolve(node.inheritedContext);
        node.automaticNarration = resolve(node.inheritedContext, { speaker: node.ownNarration.speaker });
        node.narrationContext = { ...node.inheritedContext, speaker: node.ownNarration.speaker || node.inheritedContext.speaker };
        if (node === real[0]) node.narrationContext.storyVoice = story.voice || '';
        else if (node.ownNarration.voice) { node.narrationContext.sectionVoice = node.ownNarration.voice; node.narrationContext.sectionLabel = node.kind + ': ' + node.title; }
        node.narration = resolve(node.narrationContext);
        if (node.narration.speaker) speakers.add(node.narration.speaker);
        if (node.narration.voice) voices.add(node.narration.voice);
        for (const block of node.textBlocks) {
            block.defaults = node.narration; block.context = node.narrationContext; block.ids = ids;
            annotateBlock(block, node.narration, ids, block.from === node.textBlocks[0].from ? node.tags.findLast(tag => tag.key === 'id') : null);
            for (const paragraph of block.paragraphs) {
                speakers.add(paragraph.speaker); if (paragraph.voice) voices.add(paragraph.voice);
            }
        }
    }
    for (const node of real) node.narrationOptions = { speakers: [...speakers].sort(), voices: [...voices].sort() };
}
function annotateBlock(block, defaults, ids, firstId = null) {
    block.defaults = defaults; block.ids = ids;
    let offset = 0;
    block.paragraphs = (block.rows || []).flatMap((row, index) => {
        row.from = offset; offset += row.text.length + 1;
        const own = metadata(row.suffix);
        row.id = own.id || (index === 0 ? firstId?.value : '') || '';
        if (index === 0 && firstId && !own.id) block.externalIdTag = firstId;
        if (row.id) ids.add(row.id);
        const context = block.context || { speaker: defaults.speaker, storyVoice: defaults.voice };
        return row.text.trim() ? [{ ...row, index, own, id: row.id, automaticNarration: resolve(context, { speaker: own.speaker }), ...resolve(context, own) }] : [];
    });
}
function draftBlock(block, text, content, start) {
    const sourceRows = content.split('\n'); let offset = 0;
    const rows = text.split('\n').map((value, index) => {
        const row = { text: value, suffix: sourceRows[index].slice(value.length), sourceFrom: start + offset, sourceTo: start + offset + value.length };
        offset += sourceRows[index].length + 1; return row;
    });
    const draft = { ...block, document: block.file.document.state.doc, from: start, to: start + content.length, text, rows, externalIdTag: null, insertBeforeStructure: false };
    annotateBlock(draft, block.defaults, block.ids);
    return draft;
}
// Story defaults can change without editing this file. Keep the live prose
// draft (including trailing spaces) while refreshing its resolved metadata.
function refreshNarration(block, context, ids = block.ids) {
    return { ...block, context, defaults: resolve(context), ids,
        paragraphs: (block.paragraphs || []).map(paragraph => ({ ...paragraph,
            automaticNarration: resolve(context, { speaker: paragraph.own.speaker }), ...resolve(context, paragraph.own) })) };
}

function current(block) {
    if (!block?.file || block.document !== block.file.document.state.doc) throw new Error('This content changed in source. Select it again.');
}
function apply(changes) {
    const byFile = new Map();
    for (const { file, ...change } of changes) { if (!byFile.has(file)) byFile.set(file, []); byFile.get(file).push(change); }
    for (const [file, edits] of byFile) file.document.dispatch({ changes: edits, annotations: isolateHistory.of('full') });
}
function idChanges(nodes, targets) {
    for (const node of targets) current(node);
    const ids = new Set(nodes.flatMap(node => (node.textBlocks || []).flatMap(block => block.paragraphs || []).map(p => p.id).filter(Boolean)));
    return targets.flatMap(node => node.textBlocks.flatMap(block => block.paragraphs.filter(p => !p.id).map(p => ({ file: node.file, from: p.sourceTo, insert: ' # id: ' + uniqueId(ids) }))));
}
function editDefaults(nodes, node, values) {
    validate(values); current(node);
    const tags = node.tags, changes = [], additions = [];
    for (const [key, value] of Object.entries(values)) {
        const matches = tags.filter(tag => tag.key === key);
        if (matches.length === 1 && matches[0].value === value) continue;
        const insert = value ? '# ' + key + ': ' + escape(value) + '\n' : '';
        if (matches.length) matches.forEach((tag, i) => changes.push({ file: node.file, from: tag.from, to: tag.to, insert: i ? '' : insert }));
        else if (insert) additions.push(insert);
    }
    if (additions.length) changes.push({ file: node.file, from: node.bodyFrom, insert: (node.bodyFrom && node.document.sliceString(node.bodyFrom - 1, node.bodyFrom) !== '\n' ? '\n' : '') + additions.join('') });
    if (Object.values(values).some(Boolean)) changes.push(...idChanges(nodes, nodes.filter(candidate => candidate.file && candidate.kind !== 'Function' && (node.kind === 'Story entry' || candidate.id === node.id || (candidate.file === node.file && candidate.path.startsWith(node.path + '.'))))));
    apply(changes);
}
function editParagraph(nodes, block, index, values) {
    validate(values); current(block);
    const paragraph = block.paragraphs.find(p => p.index === index);
    if (!paragraph) throw new Error('Select a spoken paragraph.');
    const ids = new Set(nodes.flatMap(node => (node.textBlocks || []).flatMap(block => block.paragraphs || []).map(p => p.id).filter(Boolean)));
    const fields = { ...values };
    if (!paragraph.id) fields.id = uniqueId(ids);
    const suffix = suffixWith(paragraph.suffix, fields);
    if (suffix !== paragraph.suffix) apply([{ file: block.file, from: paragraph.sourceTo, to: block.document.lineAt(paragraph.sourceTo).to, insert: suffix }]);
}
function editCatalog(nodes, values) {
    const next = validateCatalog(values), root = nodes.find(node => node.kind === 'Story entry');
    current(root);
    const previous = catalog(root.tags.map(tag => tag.key + ': ' + tag.value));
    const used = new Set(nodes.filter(node => node.file && node.kind !== 'Function').flatMap(node => [node.ownNarration.speaker, ...node.textBlocks.flatMap(block => (block.paragraphs || []).map(p => p.own.speaker))]));
    if (previous.characters.some(character => used.has(character.name) && !next.characters.some(value => value.name === character.name))) throw new Error('This character is used in the story. Change its assignments before removing it.');
    const fields = { voice_option: next.voices, character_voice: next.characters.map(value => JSON.stringify([value.name, value.voice])) };
    const changes = [], additions = [];
    for (const [key, values] of Object.entries(fields)) {
        const tags = root.tags.filter(tag => tag.key === key);
        if (JSON.stringify(tags.map(tag => tag.value)) === JSON.stringify(values)) continue;
        const text = values.map(value => '# ' + key + ': ' + escape(value) + '\n').join('');
        if (tags.length) tags.forEach((tag, index) => changes.push({ file: root.file, from: tag.from, to: tag.to, insert: index ? '' : text }));
        else additions.push(text);
    }
    if (additions.some(Boolean)) changes.push({ file: root.file, from: root.bodyFrom, insert: additions.join('') });
    if (next.characters.some(character => character.voice) && JSON.stringify(previous.characters) !== JSON.stringify(next.characters)) changes.push(...idChanges(nodes, nodes.filter(node => node.file && node.kind !== 'Function')));
    apply(changes);
}
function renderText(block, text) {
    if (!block.rows) return text.split('\n').map(value => value.trim() && block.defaults?.voice ? value + ' # id: ' + uniqueId(block.ids) : value).join('\n');
    let from = 0, oldTo = block.text.length, newTo = text.length;
    while (from < oldTo && from < newTo && block.text[from] === text[from]) from++;
    while (oldTo > from && newTo > from && block.text[oldTo - 1] === text[newTo - 1]) { oldTo--; newTo--; }
    const change = ChangeSet.of({ from, to: oldTo, insert: text.slice(from, newTo) }, block.text.length);
    const doc = Text.of(text.split('\n')), suffixes = new Map();
    for (const [index, row] of block.rows.entries()) {
        const end = row.from + row.text.length;
        if (oldTo > from && from <= row.from && oldTo > end && newTo === from) continue;
        const mapped = change.mapPos(row.from, 1), line = doc.lines === block.rows.length ? index + 1 : doc.lineAt(Math.min(mapped, doc.length)).number;
        if (!suffixes.has(line)) suffixes.set(line, row.id && !metadata(row.suffix).id ? suffixWith(row.suffix, { id: row.id }) : row.suffix);
        else {
            const previous = inline(suffixes.get(line)), next = inline(row.suffix);
            const extras = next.tags.filter(tag => !['id', 'speaker', 'voice'].includes(tag.key));
            suffixes.set(line, [...previous.tags, ...extras].map(tag => ' ' + tag.raw).join('') + [previous.comment, next.comment].filter(Boolean).map(comment => ' ' + comment).join(''));
        }
    }
    return text.split('\n').map((value, index) => {
        let suffix = suffixes.get(index + 1) || '';
        // A cleared paragraph has no voice assignment. Leaving its overrides
        // on a tag-only line would turn them into section defaults in Ink.
        if (!value.trim()) suffix = suffixWith(suffix, { speaker: null, voice: null });
        if (value.trim() && (block.defaults?.voice || block.rows.some(row => row.id)) && !metadata(suffix).id) suffix = suffixWith(suffix, { id: uniqueId(block.ids) });
        return value + suffix;
    }).join('\n');
}
function ensureNarrationIds(nodes) { apply(idChanges(nodes, nodes.filter(node => node.file && node.kind !== 'Function'))); }
module.exports = { ensureNarrationIds, appendText, annotateNarration, editDefaults, editParagraph, editCatalog, renderText, draftBlock, refreshNarration };
