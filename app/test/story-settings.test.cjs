const { it: test } = require('mocha');
const assert = require('node:assert/strict');
const { Compiler } = require('inkjs/full');
const { undo } = require('@codemirror/commands');
const { InkMode } = require('../renderer/inkLanguage');
const { InkDocument } = require('../renderer/inkDocument');
const { InkFileSymbols } = require('../renderer/inkFileSymbols');
const { buildStoryMap } = require('../renderer/storyMapModel');
const { storySettings, editCatalog } = require('../renderer/inkStorySettings');
const { editDefaults, editParagraph, refreshNarration } = require('../renderer/inkNarration');

function project(main, chapter, run) {
    const files = [main, chapter].map((text, i) => {
        const inkMode = new InkMode(''), document = new InkDocument(text, inkMode);
        const file = { inkMode, document, relativePath: () => i ? 'chapter.ink' : 'story.ink', getValue: () => document.getValue() };
        file.symbols = new InkFileSymbols(file, { includesChanged() {} }); return file;
    });
    const nodes = () => buildStoryMap(files).nodes, section = path => nodes().find(node => node.path === path && (path || node.file === files[0]));
    try { run({ files, nodes, section }); } finally { for (const file of files) { file.symbols.dispose(); file.document.dispose(); } }
}
const main = '# title: Clinic\n# voice: samantha\nINCLUDE chapter.ink\n-> clinic\n';
const chapter = '=== clinic ===\n# speaker: Medic\nRain falls.\nBring the box. # speaker: Radio\n-> clinic.doorway\n= doorway\nWait here.\n-> street\n=== street ===\nThe city listens.\n-> END\n';
const catalog = { voices: ['samantha', 'sadie', 'grete', 'unused'], characters: [{ name: 'Medic', voice: 'sadie' }, { name: 'Radio', voice: 'grete' }] };

test('story catalog survives native Ink tags and supplies character voices across files and stitches', () => project(main, chapter, ({ nodes, section, files }) => {
    editCatalog(nodes(), catalog);
    const settings = storySettings(nodes());
    assert.deepEqual(settings.savedVoices, catalog.voices);
    assert.deepEqual(settings.characters, catalog.characters);
    assert.equal(section('clinic').textBlocks[0].paragraphs[0].voice, 'sadie');
    assert.equal(section('clinic').textBlocks[0].paragraphs[1].voice, 'grete');
    assert.equal(section('clinic.doorway').textBlocks[0].paragraphs[0].voice, 'sadie');
    assert.equal(section('street').textBlocks[0].paragraphs[0].voice, 'samantha');
    assert(!files[1].getValue().includes('# voice: sadie'), 'Resolved voices must not be stamped into the content');
    const compiler = new Compiler(files[0].getValue(), { errorHandler() {}, fileHandler: { ResolveInkFilename: name => name, LoadInkFileContents: () => files[1].getValue() } });
    const story = compiler.Compile(); assert.deepEqual(compiler.errors, []);
    assert(story.globalTags.includes('character_voice: ["Medic","sadie"]'));
    assert(story.globalTags.includes('voice_option: unused'));
}));

test('mapping changes follow inherited characters but preserve explicit voices and IDs', () => project(main, chapter, ({ nodes, section }) => {
    editCatalog(nodes(), catalog);
    const block = section('clinic').textBlocks[0], ids = block.paragraphs.map(p => p.id);
    editParagraph(nodes(), block, 0, { voice: 'grete' });
    editCatalog(nodes(), { ...catalog, characters: [{ name: 'Medic', voice: 'samantha' }, { name: 'Radio', voice: 'sadie' }] });
    assert.equal(section('clinic').textBlocks[0].paragraphs[0].voice, 'grete');
    assert.equal(section('clinic').textBlocks[0].paragraphs[1].voice, 'sadie');
    assert.deepEqual(section('clinic').textBlocks[0].paragraphs.map(p => p.id), ids);
    editParagraph(nodes(), section('clinic').textBlocks[0], 0, { voice: null });
    assert.equal(section('clinic').textBlocks[0].paragraphs[0].voice, 'samantha');
    editDefaults(nodes(), section('clinic'), { voice: 'grete' });
    assert.equal(section('clinic').textBlocks[0].paragraphs[1].voice, 'grete', 'Explicit section overrides keep their meaning');
}));

test('catalog changes preserve unknown metadata, CRLF, escaped names, and source undo', () => project(main.replace(/\n/g, '\r\n'), chapter, ({ nodes, files }) => {
    const characters = [{ name: 'Medic {night} / #1', voice: 'provider/voice#one' }];
    const before = files[0].getValue();
    editCatalog(nodes(), { voices: ['provider/voice#one'], characters });
    assert.deepEqual(storySettings(nodes()).characters, characters);
    assert(files[0].getValue().includes('# title: Clinic\r\n'));
    assert(!files[0].getValue().replace(/\r\n/g, '').includes('\n'));
    new Compiler(files[0].getValue().replace('INCLUDE chapter.ink', '').replace('-> clinic', '-> END')).Compile();
    assert(undo({ state: files[0].document.state, dispatch: tr => files[0].document.dispatch(tr) }));
    assert.equal(files[0].getValue(), before);
}));

test('invalid or ambiguous catalogs and deleting used characters never change source', () => project(main, chapter, ({ nodes, files }) => {
    const before = files[0].getValue();
    assert.throws(() => editCatalog(nodes(), { voices: [], characters: [{ name: 'Medic', voice: 'sadie' }, { name: 'Medic', voice: 'grete' }] }), /duplicate/i);
    assert.throws(() => editCatalog(nodes(), { voices: ['bad\nvoice'], characters: [] }), /single line/i);
    assert.equal(files[0].getValue(), before);
    editCatalog(nodes(), catalog);
    const authored = files[0].getValue();
    assert.throws(() => editCatalog(nodes(), { voices: catalog.voices, characters: [] }), /used/i);
    assert.equal(files[0].getValue(), authored);
}));

test('the exported player resolves the same character voices as the source editor', () => project(main, chapter, ({ nodes, files }) => {
    editCatalog(nodes(), catalog);
    const compiler = new Compiler(files[0].getValue(), { errorHandler() {}, fileHandler: { ResolveInkFilename: name => name, LoadInkFileContents: () => files[1].getValue() } });
    const story = compiler.Compile(); assert.deepEqual(compiler.errors, []);
    const contract = require('../../templates/dimm-city/contract');
    const lines = [];
    while (story.canContinue) { story.Continue(); const line = contract.readLine(story); if (line.text) lines.push([line.speaker, line.voice]); }
    assert.deepEqual(lines, [['Medic', 'sadie'], ['Radio', 'grete'], ['Medic', 'sadie'], ['Narrator', 'samantha']]);
}));

test('refreshing story inheritance retains an included writing draft and its source ranges', () => project(main, chapter, ({ nodes, section }) => {
    editCatalog(nodes(), catalog);
    const block = section('clinic').textBlocks[0], draft = { ...block, text: block.text + '  \n' };
    const refreshed = refreshNarration(draft, { ...block.context, characters: [{ name: 'Medic', voice: 'grete' }] });
    assert.equal(refreshed.text, draft.text); assert.equal(refreshed.document, draft.document);
    assert.equal(refreshed.from, draft.from); assert.equal(refreshed.to, draft.to);
    assert.deepEqual(refreshed.paragraphs.map(p => p.id), draft.paragraphs.map(p => p.id));
    assert.equal(refreshed.paragraphs[0].voice, 'grete');
}));
