const { it: test } = require('mocha');
const assert = require('node:assert/strict');
const { Compiler } = require('inkjs/full');
const { undo } = require('@codemirror/commands');
const { InkMode } = require('../renderer/inkLanguage');
const { InkDocument } = require('../renderer/inkDocument');
const { InkFileSymbols } = require('../renderer/inkFileSymbols');
const { buildStoryMap, updateTextContent } = require('../renderer/storyMapModel');
const { editDefaults, editParagraph } = require('../renderer/inkNarration');
function project(source, test) {
    const inkMode = new InkMode(''), document = new InkDocument(source, inkMode);
    const file = { inkMode, document, relativePath: () => 'story.ink', getValue: () => document.getValue() };
    file.symbols = new InkFileSymbols(file, { includesChanged() {} });
    const graph = () => buildStoryMap([file]);
    try { test({ file, graph, section: name => graph().nodes.find(node => node.path === name) }); }
    finally { file.symbols.dispose(); document.dispose(); }
}
const source = '# title: Voices\n-> clinic\n=== clinic ===\nThe room is quiet.\nDid you bring the supplies?\nThe courier nods.\n-> END\n=== street ===\nThe street is empty.\n-> END\n';
test('narration defaults and per-paragraph voices remain valid Ink in one writing surface', () => project(source, ({ file, graph, section }) => {
    editDefaults(graph().nodes, section(''), { voice: 'samantha' });
    let block = section('clinic').textBlocks[0];
    assert.equal(block.paragraphs.length, 3);
    editParagraph(graph().nodes, block, 1, { speaker: 'Medic', voice: 'sadie' });
    block = section('clinic').textBlocks[0];
    assert.equal(section('clinic').textBlocks.length, 1, 'Narration metadata must not split the editor');
    assert.equal(block.text, 'The room is quiet.\nDid you bring the supplies?\nThe courier nods.');
    assert.equal(block.paragraphs[0].voice, 'samantha');
    assert.equal(block.paragraphs[1].speaker, 'Medic'); assert.equal(block.paragraphs[1].voice, 'sadie');
    assert.equal(block.paragraphs[2].voice, 'samantha', 'A line override cannot leak into the following line');
    const ids = block.paragraphs.map(p => p.id);
    assert.equal(new Set(ids).size, 3); assert(ids.every(id => /^[a-z][a-z0-9_-]{0,63}$/.test(id)));
    const story = new Compiler(file.getValue()).Compile();
    assert(story.globalTags.includes('voice: samantha'));
    story.Continue(); story.Continue(); assert(story.currentTags.includes('speaker: Medic')); assert(story.currentTags.includes('voice: sadie'));
}));
test('section and stitch defaults inherit by source scope and do not leak into siblings', () => project(source.replace('The room is quiet.', '# voice: sadie\nThe room is quiet.').replace('-> END\n=== street', '= doorway\nThe door opens.\n-> END\n=== street'), ({ graph, section }) => {
    editDefaults(graph().nodes, section(''), { voice: 'samantha' });
    assert.equal(section('clinic').narration.voice, 'sadie');
    assert.equal(section('clinic.doorway').narration.voice, 'sadie');
    assert.equal(section('street').narration.voice, 'samantha');
    editDefaults(graph().nodes, section('clinic'), { voice: null });
    assert.equal(section('clinic.doorway').narration.voice, 'samantha');
}));
test('text changes, paragraph splits and merges preserve stable IDs and unrelated metadata', () => project(source.replace('The room is quiet.', 'The room is quiet. # CLASS: opening // keep'), ({ file, graph, section }) => {
    editDefaults(graph().nodes, section(''), { voice: 'samantha' });
    let block = section('clinic').textBlocks[0], ids = block.paragraphs.map(p => p.id);
    updateTextContent([file], block, block.text.replace('quiet', 'warm'));
    block = section('clinic').textBlocks[0]; assert.deepEqual(block.paragraphs.map(p => p.id), ids);
    assert(file.getValue().includes('# CLASS: opening')); assert(file.getValue().includes('// keep'));
    updateTextContent([file], block, block.text.replace('The room is warm.', 'The room is warm.\nA lamp burns.'));
    block = section('clinic').textBlocks[0];
    assert.equal(block.paragraphs[0].id, ids[0]); assert.equal(block.paragraphs[2].id, ids[1]);
    assert(block.paragraphs[1].id && !ids.includes(block.paragraphs[1].id));
    updateTextContent([file], block, block.text.replace('warm.\nA lamp burns.', 'warm. A lamp burns.'));
    block = section('clinic').textBlocks[0]; assert.deepEqual(block.paragraphs.map(p => p.id), ids);
    new Compiler(file.getValue()).Compile();
}));
test('clearing paragraph overrides preserves IDs, source edits round-trip and one undo restores assignment', () => project(source, ({ file, graph, section }) => {
    editDefaults(graph().nodes, section(''), { voice: 'samantha' });
    let block = section('clinic').textBlocks[0], before = file.getValue(), id = block.paragraphs[1].id;
    editParagraph(graph().nodes, block, 1, { speaker: 'Medic', voice: 'sadie' });
    assert(undo({ state: file.document.state, dispatch: tr => file.document.dispatch(tr) })); assert.equal(file.getValue(), before);
    block = section('clinic').textBlocks[0]; editParagraph(graph().nodes, block, 1, { voice: 'grete' });
    editParagraph(graph().nodes, section('clinic').textBlocks[0], 1, { speaker: null, voice: null });
    block = section('clinic').textBlocks[0]; assert.equal(block.paragraphs[1].id, id); assert.equal(block.paragraphs[1].voice, 'samantha');
    const text = file.getValue(), from = text.indexOf('voice: samantha') + 7;
    file.document.dispatch({ changes: { from, to: from + 8, insert: 'sadie' } });
    assert.equal(section('clinic').textBlocks[0].paragraphs[2].voice, 'sadie');
}));
test('stale and unsafe narration edits leave source unchanged', () => project(source, ({ file, graph, section }) => {
    const block = section('clinic').textBlocks[0];
    assert.throws(() => editParagraph(graph().nodes, block, 0, { voice: 'sadie\n-> END' }), /single line/i);
    assert.equal(file.getValue(), source);
    editDefaults(graph().nodes, section(''), { voice: 'samantha' });
    const current = file.getValue();
    assert.throws(() => editParagraph(graph().nodes, block, 0, { voice: 'sadie' }), /changed/i);
    assert.equal(file.getValue(), current);
}));

test('an existing standalone line ID survives prose edits without becoming duplicated', () => project(source.replace('The room is quiet.', '# id: existing_intro\nThe room is quiet.'), ({ file, graph, section }) => {
    editDefaults(graph().nodes, section(''), { voice: 'samantha' });
    const block = section('clinic').textBlocks[0];
    assert.equal(block.paragraphs[0].id, 'existing_intro');
    updateTextContent([file], block, block.text.replace('quiet', 'warm'));
    assert.equal(section('clinic').textBlocks[0].paragraphs[0].id, 'existing_intro');
    assert.equal(file.getValue().match(/id: existing_intro/g).length, 1);
    new Compiler(file.getValue()).Compile();
}));

test('voice values are literal metadata and a blank section voice inherits its parent', () => project(source.replace('The room is quiet.', '# voice:\nThe room is quiet.'), ({ file, graph, section }) => {
    editDefaults(graph().nodes, section(''), { voice: 'provider/voice#one', speaker: 'A {narrator}' });
    assert.equal(section('clinic').narration.voice, 'provider/voice#one');
    const runtime = new Compiler(file.getValue()).Compile();
    assert(runtime.globalTags.includes('voice: provider/voice#one'));
    assert(runtime.globalTags.includes('speaker: A {narrator}'));
}));

test('normal typing retains spaces before hidden tags and preserves empty paragraph drafts', () => project(source, ({ file, graph, section }) => {
    editDefaults(graph().nodes, section(''), { voice: 'samantha' });
    let block = section('clinic').textBlocks[0], id = block.paragraphs[0].id;
    const rest = '\nDid you bring the supplies?\nThe courier nods.';
    for (const first of ['A', 'A ', 'A b', 'A blue ', '', 'A new sentence.']) {
        const value = first + rest;
        block = updateTextContent([file], block, value);
        assert.equal(block.text, value, 'The writing surface must not trim typed spaces or blank rows');
    }
    assert.equal(block.paragraphs[0].id, id);
    assert(file.getValue().includes('A new sentence. # id: ' + id));
}));

test('bulk prose replacement keeps paragraph IDs and voice assignments in place', () => project(source, ({ file, graph, section }) => {
    editDefaults(graph().nodes, section(''), { voice: 'samantha' });
    editParagraph(graph().nodes, section('clinic').textBlocks[0], 1, { voice: 'sadie', speaker: 'Medic' });
    const block = section('clinic').textBlocks[0], ids = block.paragraphs.map(p => p.id);
    updateTextContent([file], block, 'Night falls.\nWhere is the box?\nHere it is.');
    const updated = section('clinic').textBlocks[0];
    assert.deepEqual(updated.paragraphs.map(p => p.id), ids);
    assert.deepEqual(updated.paragraphs.map(p => p.voice), ['samantha', 'sadie', 'samantha']);
    new Compiler(file.getValue()).Compile();
}));

test('merging paragraphs keeps both source comments and unrelated tags', () => project(source.replace('The room is quiet.', 'The room is quiet. # CLASS: first // first note').replace('Did you bring the supplies?', 'Did you bring the supplies? # custom: keep // second note'), ({ file, graph, section }) => {
    editDefaults(graph().nodes, section(''), { voice: 'samantha' });
    const block = section('clinic').textBlocks[0];
    updateTextContent([file], block, block.text.replace('quiet.\nDid', 'quiet. Did'));
    for (const value of ['# CLASS: first', '# custom: keep', '// first note', '// second note']) assert(file.getValue().includes(value));
    new Compiler(file.getValue()).Compile();
}));

test('clearing the first paragraph cannot turn its voice override into section defaults', () => project(source, ({ file, graph, section }) => {
    editDefaults(graph().nodes, section(''), { voice: 'samantha' });
    editParagraph(graph().nodes, section('clinic').textBlocks[0], 0, { speaker: 'Medic', voice: 'sadie' });
    let block = section('clinic').textBlocks[0], id = block.paragraphs[0].id;
    block = updateTextContent([file], block, block.text.replace('The room is quiet.', ''));
    assert.equal(section('clinic').narration.voice, 'samantha');
    assert.equal(section('clinic').textBlocks[0].paragraphs[0].speaker, 'Narrator');
    block = updateTextContent([file], block, 'A new opening.' + block.text);
    assert.equal(block.paragraphs[0].id, id);
    new Compiler(file.getValue()).Compile();
}));


test('dynamic paragraph mode preserves its explicit voice, source tags and undo history', () => project(source, ({ file, graph, section }) => {
    editDefaults(graph().nodes, section(''), { voice: 'samantha' });
    let block = section('clinic').textBlocks[0];
    editParagraph(graph().nodes, block, 0, { voice: 'sadie', narration: 'dynamic' });
    block = section('clinic').textBlocks[0];
    assert.equal(block.paragraphs[0].voice, 'sadie'); assert.equal(block.paragraphs[0].own.narration, 'dynamic');
    const runtime = new Compiler(file.getValue()).Compile(); runtime.Continue();
    assert(runtime.currentTags.includes('narration: dynamic')); assert(runtime.currentTags.includes('voice: sadie'));
    editParagraph(graph().nodes, block, 0, { narration: null });
    assert.equal(section('clinic').textBlocks[0].paragraphs[0].voice, 'sadie');
    assert(undo({ state: file.document.state, dispatch: tr => file.document.dispatch(tr) }));
    assert.equal(section('clinic').textBlocks[0].paragraphs[0].own.narration, 'dynamic');
}));
