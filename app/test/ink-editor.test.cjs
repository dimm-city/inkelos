const { it: test } = require('mocha');
const assert = require('node:assert/strict');
const { EditorState, EditorSelection, Compartment, StateEffect } = require('@codemirror/state');
const { undo, redo, undoDepth } = require('@codemirror/commands');
const { ensureSyntaxTree, foldedRanges, foldEffect, codeFolding } = require('@codemirror/language');
const { CompletionContext } = require('@codemirror/autocomplete');
const { InkMode, tokenAt, inkFold } = require('../renderer/inkLanguage.js');
const { InkDocument } = require('../renderer/inkDocument.js');
const { InkFileSymbols } = require('../renderer/inkFileSymbols.js');
const { inkCompleter } = require('../renderer/inkCompleter.js');

const mode = new InkMode('>>>');
const tokens = source => [...mode.tokens(source)];
const ofType = (source, type) => tokens(source).filter(token => token.type === type).map(token => token.value);
const stateFor = source => EditorState.create({ doc: source, extensions: mode.extension });
const execute = (command, doc) => command({ state: doc.state, dispatch: tr => doc.dispatch(tr) });

// These are the token names used by Inky's existing themes, symbols and code links.
test('Ink declarations, labels, includes, externals and nested diverts retain their token identities', () => {
    const source = 'INCLUDE chapter.ink\nVAR coins = 2\nLIST colours = red, green\nEXTERNAL greet(name)\n=== function twice(x) ===\n= shop\n* (buy) [Buy] -> shop(f(2), -> shop)\n- (paid) Done';
    assert.deepEqual(ofType(source, 'include.filepath'), ['chapter.ink']);
    assert.deepEqual(ofType(source, 'flow.knot.declaration.name'), ['twice']);
    assert.deepEqual(ofType(source, 'flow.knot.declaration.function'), ['function']);
    assert.deepEqual(ofType(source, 'flow.stitch.declaration.name'), ['shop']);
    assert.deepEqual(ofType(source, 'choice.label.name'), ['buy']);
    assert.deepEqual(ofType(source, 'gather.label.name'), ['paid']);
    assert.deepEqual(ofType(source, 'external.declaration.name'), ['greet']);
    assert.deepEqual(ofType(source, 'divert.target'), ['shop', 'shop']);
    assert(ofType(source, 'var-decl.name').includes('coins'));
    assert(ofType(source, 'list-decl.name').includes('colours'));
});

test('multiline comments, blank lines and logic unwind without leaking into later declarations', () => {
    const source = '/* comment\n\n=== hidden ===\n*/\n{\n- true:\n  Yes {coins}.\n- else:\n  No.\n}\n=== visible ===\n* [Go] -> visible';
    assert.deepEqual(ofType(source, 'flow.knot.declaration.name'), ['visible']);
    assert.deepEqual(ofType(source, 'divert.target'), ['visible']);
    const state = stateFor(source);
    ensureSyntaxTree(state, state.doc.length, 1000);
    assert.equal(tokenAt(state, source.indexOf('hidden') + 3).type, 'comment.block.json');
    assert.equal(tokenAt(state, source.lastIndexOf('visible') + 3).type, 'divert.target');
});

test('escapes, tags, TODO, glue, sequence and custom instructions remain distinct', () => {
    const source = '\\# escaped <> {&red|blue}\n# title: Test\nTODO fix this\n>>> scene';
    for (const type of ['escape', 'glue', 'logic.sequence.operator', 'tag', 'todo.TODO', 'customInstruction.punctuation']) {
        assert(tokens(source).some(token => token.type === type), type);
    }
});

test('the stream parser updates tokens after an edit changes a multiline context', () => {
    let state = stateFor('/*\n=== hidden ===\n*/\n-> target');
    const pos = state.doc.toString().indexOf('hidden') + 3;
    assert.equal(tokenAt(state, pos).type, 'comment.block.json');
    state = state.update({ changes: { from: 0, to: 2, insert: '//'} }).state;
    assert.equal(tokenAt(state, pos).type, 'flow.knot.declaration.name');
    assert.equal(tokenAt(state, state.doc.length).type, 'divert.target');
});

test('token ranges cover every character and unfinished syntax terminates', () => {
    const lines = ['* [unfinished {x:', '-> shop(f(2), -> other)', '/* unclosed', '', 'continued', '*/ text', 'VAR x = 10 // hi', '{', '- else:', '}', 'x'.repeat(10000)];
    const stack = [mode.start];
    for (const line of lines) {
        const result = mode.tokenizeLine(line, stack);
        assert.equal(result.map(token => token.value).join(''), line);
        let offset = 0;
        for (const token of result) { assert.equal(token.start, offset); offset = token.end; }
        assert.equal(offset, line.length);
    }
});

test('knot folds include stitches; stitch folds stop at the next declaration and trim empty lines', () => {
    const state = stateFor('=== first ===\ntext\n= one\nbody\n\n= two\nlast\n\n=== second ===\nend');
    assert.deepEqual(inkFold(state, 0), { from: state.doc.line(1).to, to: state.doc.line(7).to });
    assert.deepEqual(inkFold(state, state.doc.line(3).from), { from: state.doc.line(3).to, to: state.doc.line(4).to });
    assert.equal(inkFold(state, state.doc.line(2).from), null);
    assert.equal(inkFold(stateFor('=== empty ==='), 0), null);
});

test('separate files preserve their text, selection, folds and undo history', () => {
    const first = new InkDocument('=== start ===\ntext', mode), second = new InkDocument('other', mode);
    first.dispatch({ effects: StateEffect.appendConfig.of(codeFolding()) });
    first.dispatch({ effects: foldEffect.of(inkFold(first.state, 0)) });
    first.dispatch({ changes: { from: first.state.doc.length, insert: ' revised' }, selection: { anchor: 2 } });
    second.dispatch({ changes: { from: 0, insert: 'second ' }, selection: { anchor: 4 } });
    assert.equal(first.state.selection.main.head, 2);
    assert.equal(second.state.selection.main.head, 4);
    assert.equal(foldedRanges(first.state).size, 1);
    assert(execute(undo, second));
    assert.equal(second.getValue(), 'other');
    assert(first.getValue().endsWith(' revised'));
    assert(execute(undo, first));
    assert.equal(first.getValue(), '=== start ===\ntext');
    assert(execute(redo, first));
    assert(first.getValue().endsWith(' revised'));
});

test('disk reload clears undo while preserving presentation preferences and clamping selections', () => {
    const doc = new InkDocument('original', mode), preference = new Compartment();
    doc.dispatch({ effects: StateEffect.appendConfig.of(preference.of(EditorState.tabSize.of(2))) });
    doc.dispatch({ effects: preference.reconfigure(EditorState.tabSize.of(8)) });
    doc.dispatch({ changes: { from: 8, insert: ' edit' }, selection: { anchor: 13 } });
    assert.equal(undoDepth(doc.state), 1);
    let changes = 0; doc.onChange(() => changes++);
    doc.setValue('disk', true);
    assert.equal(doc.getValue(), 'disk');
    assert.equal(doc.state.selection.main.head, 4);
    assert.equal(undoDepth(doc.state), 0);
    assert.equal(doc.state.facet(EditorState.tabSize), 8);
    assert.equal(changes, 1);
});

test('changing instruction prefixes preserves file history and invalidates highlighting', () => {
    const doc = new InkDocument('>>> image', new InkMode());
    doc.dispatch({ changes: { from: doc.state.doc.length, insert: '!' } });
    doc.setMode(mode);
    assert.equal(tokenAt(doc.state, 2).type, 'customInstruction.punctuation');
    assert.equal(undoDepth(doc.state), 1);
    assert(execute(undo, doc));
    assert.equal(doc.getValue(), '>>> image');
});

test('multiple selections replace together and undo together', () => {
    const doc = new InkDocument('x is {x}', mode);
    doc.dispatch({ selection: EditorSelection.create([EditorSelection.range(0, 1), EditorSelection.range(6, 7)]) });
    doc.dispatch(doc.state.replaceSelection('coins'));
    assert.equal(doc.getValue(), 'coins is {coins}');
    assert(execute(undo, doc));
    assert.equal(doc.getValue(), 'x is {x}');
});

test('symbol parsing retains includes, metadata, function flags and nested source locations', () => {
    const source = '# title: Test\nINCLUDE chapter.ink\nVAR coins = 1\nEXTERNAL greet(name)\n=== function twice(x) ===\n~ return x * 2\n=== start ===\n= shop\n* (buy) Buy -> shop\n- (paid) Paid\n';
    const file = { document: new InkDocument(source, mode), inkMode: mode, getValue: () => source };
    let includes; const symbols = new InkFileSymbols(file, { includesChanged: value => includes = value });
    symbols.parse();
    assert.deepEqual(includes, ['chapter.ink']);
    assert.equal(symbols.getLastIncludeRow(), 1);
    assert.equal(symbols.globalDictionaryStyleTags.title, 'Test');
    assert(symbols.getSymbols().twice.isfunc);
    const shop = symbols.getSymbols().start.innerSymbols.shop;
    assert.equal(shop.row, 7); assert.equal(shop.column, 2);
    assert.equal(shop.innerSymbols.buy.row, 8);
    assert.equal(shop.innerSymbols.paid.row, 9);
    assert(symbols.getCachedVariables().has('coins'));
    assert(symbols.getCachedExternals().has('greet'));
    assert(symbols.getCachedDivertTargets().has('shop'));
});

test('completion offers targets in diverts, variables in logic and vocabulary in prose', () => {
    const original = inkCompleter.inkFiles;
    const source = 'VAR coins = 1\nA lantern glows.\n=== shop ===\n-> END';
    const document = new InkDocument(source, mode);
    const file = { document, inkMode: mode, getValue: () => document.getValue() };
    file.symbols = new InkFileSymbols(file, { includesChanged() {} });
    inkCompleter.inkFiles = [file];
    try {
        const choices = source => inkCompleter.complete(new CompletionContext(stateFor(source), source.length, true)).options.map(option => option.label);
        assert(choices('-> sh').includes('shop')); assert(!choices('-> sh').includes('coins'));
        assert(choices('~ co').includes('coins')); assert(choices('~ co').includes('shop'));
        assert(choices('lan').includes('lantern')); assert(!choices('lan').includes('shop'));
        assert(choices('').includes('INCLUDE'));
        const result = inkCompleter.complete(new CompletionContext(stateFor('-> chapter.sh'), 13, true));
        assert.equal(result.from, 3);
    } finally { inkCompleter.inkFiles = original; file.symbols.dispose(); document.dispose(); }
});

test('divert navigation resolves a target from top-level prose and within nested flow scopes', () => {
    const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
    const filename = path.join(__dirname, '../renderer/inkProject.js');
    const realRequire = require('node:module').createRequire(filename);
    const context = { exports: {}, console, require(name) {
        if (name === 'electron') return { ipcRenderer: { on() {} } };
        if (['./playerView.js', './editorView.js', './navView.js', './inkFile.js', './liveCompiler.js'].includes(name)) return {};
        if (name === './i18n.js') return { _: value => value };
        return realRequire(name);
    } };
    vm.runInNewContext(fs.readFileSync(filename, 'utf8'), context, { filename });
    const shop = { name: 'shop' }, branch = { name: 'branch', innerSymbols: { shop } };
    let scope = null;
    const file = { symbols: { symbolAtPos: () => scope, getSymbols: () => ({ branch }) } };
    const project = Object.create(context.exports.InkProject.prototype);
    project.activeInkFile = file; project.files = [file];
    assert.equal(project.findSymbol('branch.shop', { row: 0, column: 0 }), shop);
    scope = { innerSymbols: { branch } };
    assert.equal(project.findSymbol('shop', { row: 0, column: 0 }), shop);
});

test('Windows and classic Mac line endings survive editing, includes, reload and undo', () => {
    for (const ending of ['\r\n', '\r', '\n']) {
        const doc = new InkDocument('first'+ending+'second', mode);
        doc.dispatch({ changes: { from: 0, insert: 'INCLUDE chapter.ink\n' } });
        assert.equal(doc.getValue(), 'INCLUDE chapter.ink'+ending+'first'+ending+'second');
        assert.equal(doc.getLine(1), 'first');
        assert(execute(undo, doc));
        assert.equal(doc.getValue(), 'first'+ending+'second');
        doc.setValue('disk'+ending+'version', true);
        assert.equal(doc.getValue(), 'disk'+ending+'version');
        assert.equal(undoDepth(doc.state), 0);
    }
});

test('InkFile loads BOM/CRLF source, tracks edits and saves inserted include lines without Ace', async () => {
    const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
    const vm = require('node:vm'), source = path.join(__dirname, '../renderer/inkFile.js');
    const realRequire = require('node:module').createRequire(source);
    const { saveSource } = require('../main-process/sourcePersistence.js');
    const context = { exports: {}, console, setTimeout, clearTimeout, require(name) {
        if (name === 'electron') return { ipcRenderer: { invoke: async (channel, request) => {
            assert.equal(channel, 'save-source'); return saveSource(request);
        } } };
        return realRequire(name);
    } };
    vm.runInNewContext(fs.readFileSync(source, 'utf8'), context, { filename: source });
    const { InkFile } = context.exports;
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'inky-editor-file-'));
    const filename = path.join(root, 'story.ink');
    let file;
    try {
        fs.writeFileSync(filename, '\uFEFFINCLUDE chapter.ink\r\nA story.\r\n');
        await new Promise((resolve, reject) => {
            file = new InkFile(filename, null, false, mode, {
                fileChanged() {}, includesChanged() {}, loadError: reject, diskLoaded: resolve
            });
        });
        assert.equal(file.getValue(), 'INCLUDE chapter.ink\r\nA story.\r\n');
        assert.equal(file.getLine(1), 'A story.');
        assert.equal(file.hasUnsavedChanges, false);
        file.compilerVersionDirty = false;
        file.addIncludeLine('next.ink');
        assert(file.hasUnsavedChanges); assert(file.compilerVersionDirty);
        assert(file.getValue().includes('INCLUDE next.ink\r\n'));
        assert(await new Promise(resolve => file.save(resolve)));
        assert.equal(fs.readFileSync(filename, 'utf8'), '\uFEFF' + file.getValue());
        assert.equal(file.hasUnsavedChanges, false);
        fs.writeFileSync(filename, 'Updated on disk.\r\n');
        await new Promise((resolve, reject) => {
            file.events.diskLoaded = resolve;
            file.tryLoadFromDisk(error => { if (error) reject(error); });
        });
        assert.equal(file.getValue(), 'Updated on disk.\r\n');
        assert.equal(undoDepth(file.document.state), 0);
        assert.equal(file.hasUnsavedChanges, false);
    } finally {
        if (file) clearTimeout(file.symbols.parseTimeout);
        fs.rmSync(root, { recursive: true, force: true });
    }
});
