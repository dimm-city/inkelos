const { it: test } = require('mocha');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { EditorState } = require('@codemirror/state');
const { ensureSyntaxTree } = require('@codemirror/language');
const { CompletionContext } = require('@codemirror/autocomplete');
const { Compiler, InkParser } = require('inkjs/compiler/Compiler');
const { InkMode, tokenAt, inkFold } = require('../renderer/inkLanguage.js');
const { InkDocument } = require('../renderer/inkDocument.js');
const { InkFileSymbols } = require('../renderer/inkFileSymbols.js');
const { inkCompleter } = require('../renderer/inkCompleter.js');

const accepted = ['café', '门', 'Ωmega', 'Привет', '한국', 'Հայ', 'שלום', 'عربي', '2doors', 'x×', 'x\u05b0', 'x\u058f'];
const rejected = ['123', 'cafe\u0301', 'हिन्दी', 'かな', 'a🦉', 'x\u0374', 'x\u0378', 'x\u0482', 'x\u0559'];
const mode = new InkMode();
const sourceFor = name => `VAR ${name} = 1\nValue: {${name}}.\n-> END\n`;
const stateFor = source => EditorState.create({ doc: source, extensions: mode.extension });
function symbolsFor(source) {
    const document = new InkDocument(source, mode), file = { document, inkMode: mode, getValue: () => document.getValue() };
    file.symbols = new InkFileSymbols(file, { includesChanged() {} }); file.symbols.parse();
    return file;
}
test('bundled native compilers and inkjs agree on representative accepted and rejected identifier names', function() {
    this.timeout(20000);
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'inky-unicode-'));
    const binary = { linux: 'inklecate_linux', darwin: 'inklecate_mac', win32: 'inklecate_win.exe' }[process.platform];
    try {
        for (const [names, expected] of [[accepted, true], [rejected, false]]) for (const name of names) {
            const source = sourceFor(name), compiler = new Compiler(source, { errorHandler() {} });
            let story; try { story = compiler.Compile(); } catch (error) { assert(!expected, `${name}: ${error.message}`); }
            assert.equal(compiler.errors.length === 0, expected, `inkjs ${name}`);
            if (expected) assert(story.ContinueMaximally().includes('Value: 1.'));
            fs.writeFileSync(path.join(root, 'story.ink'), source);
            for (const variant of ['', 'inkjs-compatible']) {
                const output = path.join(root, 'story.json'); fs.rmSync(output, { force: true });
                const result = spawnSync(path.join(__dirname, '../main-process/ink', variant, binary),
                    ['-o', output, path.join(root, 'story.ink')], { encoding: 'utf8', timeout: 5000 });
                assert.ifError(result.error);
                assert.equal(result.status === 0 && fs.existsSync(output), expected, `${variant || 'native'} ${name}: ${result.stdout}`);
            }
        }
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
test('shared identifier characters match the installed compiler BMP table including its exclusions', () => {
    const { identifier } = require('../renderer/inkIdentifiers.js');
    const pattern = new RegExp(`^${identifier}$`), characters = new InkParser('').identifierCharSet.set;
    for (let point = 0; point <= 0xffff; point++) {
        const character = String.fromCharCode(point);
        assert.equal(pattern.test(`x${character}x`), characters.has(character), `U+${point.toString(16)}`);
    }
});
test('accepted names are whole declaration symbols; rejected and purely numeric names are never whole symbols', () => {
    for (const [names, expected] of [[accepted, true], [rejected, false]]) for (const name of names) {
        const file = symbolsFor(sourceFor(name));
        try {
            assert.equal([...mode.tokens(file.getValue())].some(token => token.type === 'var-decl.name' && token.value === name), expected, name);
            assert.equal(file.symbols.getCachedVariables().has(name), expected, name);
        } finally { file.symbols.dispose(); file.document.dispose(); }
    }
});
const story = 'VAR café = 1\nLIST 状態 = 起, (終)\nEXTERNAL привет(имя)\n-> 门.入口\n=== 门 ===\n= 入口\n* (選択) [Enter]\n  -> 合流\n- (合流)\nValue: {café}.\n-> END\n=== function διπλό(αριθμός) ===\n~ return αριθμός * 2\n';
test('Unicode knots, stitches, labels, externals, lists and parameters retain exact source navigation positions', () => {
    const compiler = new Compiler(story, { errorHandler() {} }); compiler.Compile(); assert.deepEqual(compiler.errors, []);
    const file = symbolsFor(story);
    try {
        const root = file.symbols.getSymbols(), knot = root['门'], stitch = knot.innerSymbols['入口'];
        assert.equal(knot.column, 4); assert.equal(knot.row, 4);
        assert.equal(stitch.column, 2); assert.equal(stitch.row, 5);
        assert.equal(stitch.innerSymbols['選択'].column, 3);
        assert.equal(stitch.innerSymbols['合流'].row, 8);
        assert.equal(root['διπλό'].isfunc, true);
        const tokens = [...mode.tokens(story)];
        assert(tokens.some(token => token.type === 'flow.knot.declaration.parameters' && token.value === '(αριθμός)'));
        assert(tokens.some(token => token.type === 'external.declaration.parameters' && token.value === '(имя)'));
        for (const name of ['café', '状態', '起', '終']) assert(file.symbols.getCachedVariables().has(name), name);
        assert(file.symbols.getCachedExternals().has('привет'));
        const state = stateFor(story), reference = story.indexOf('门.入口');
        assert.equal(tokenAt(state, reference + 3).value, '门.入口');
        assert.deepEqual(inkFold(state, state.doc.line(5).from), { from: state.doc.line(5).to, to: state.doc.line(11).to });
        assert.deepEqual(inkFold(state, state.doc.line(6).from), { from: state.doc.line(6).to, to: state.doc.line(11).to });
    } finally { file.symbols.dispose(); file.document.dispose(); }
});
test('Unicode completion replaces a whole dotted target or variable and keeps its result valid while typing', () => {
    const file = symbolsFor(story), previous = inkCompleter.inkFiles; inkCompleter.inkFiles = [file];
    try {
        for (const [source, name, from] of [['-> 门.入', '门.入口', 3], ['~ café', 'café', 2]]) {
            const result = inkCompleter.complete(new CompletionContext(stateFor(source), source.length, false));
            assert(result); assert.equal(result.from, from); assert(result.options.some(option => option.label === name));
            assert(result.validFor.test(source.slice(from)));
            assert(!result.validFor.test('cafe\u0301')); assert(!result.validFor.test('a🦉'));
        }
    } finally { inkCompleter.inkFiles = previous; file.symbols.dispose(); file.document.dispose(); }
});
test('source navigation resolves dotted Unicode targets to the original file, row and column', () => {
    const vm = require('node:vm'), source = path.join(__dirname, '../renderer/inkProject.js');
    const realRequire = require('node:module').createRequire(source);
    const context = { exports: {}, console, require(name) {
        if (name === 'electron') return { ipcRenderer: { on() {} } };
        if (['./playerView.js', './editorView.js', './navView.js', './inkFile.js', './liveCompiler.js'].includes(name)) return {};
        if (name === './i18n.js') return { _: value => value };
        return realRequire(name);
    } };
    vm.runInNewContext(fs.readFileSync(source, 'utf8'), context, { filename: source });
    const file = symbolsFor(story), project = Object.create(context.exports.InkProject.prototype);
    project.activeInkFile = file; project.files = [file];
    try {
        const target = project.findSymbol('门.入口', { row: 3, column: 3 });
        assert.equal(target.inkFile, file); assert.equal(target.row, 5); assert.equal(target.column, 2);
    } finally { file.symbols.dispose(); file.document.dispose(); }
});
test('Unicode identifiers do not create ASCII keyword boundaries inside a name', () => {
    for (const keyword of ['VAR', 'CONST', 'LIST', 'EXTERNAL', 'TODO']) {
        const text = `${keyword}门`;
        const compiler = new Compiler(`${text}\n-> END\n`, { errorHandler() {} }), compiled = compiler.Compile();
        assert.deepEqual(compiler.errors, []); assert(compiled.ContinueMaximally().includes(text));
        assert(![...mode.tokens(text)].some(token => /keyword|todo.TODO/.test(token.type)), text);
    }
    assert([...mode.tokens('-> END门')].some(token => token.type === 'divert.target' && token.value === 'END门'));
});
test('incremental Unicode edits agree with a fresh parse and preserve UTF-16 token boundaries', () => {
    let state = stateFor(story);
    for (const [from, to, insert] of [[0, 0, '// 🦉\n'], [10, 14, 'Ωmega'], [0, 0, '/*\n'], [0, 3, '//\n']]) {
        state = state.update({ changes: { from, to, insert } }).state;
        const fresh = stateFor(state.doc.toString());
        const nodes = input => {
            const tree = ensureSyntaxTree(input, input.doc.length, 2000), result = [];
            assert(tree); tree.iterate({ enter: node => { if (node.name !== 'Document') result.push([node.from, node.to, node.name]); } });
            return result;
        };
        assert.deepEqual(nodes(state), nodes(fresh));
        const expected = [...mode.tokens(state.doc.toString())].filter(token => token.type).map(token => {
            const line = state.doc.line(token.row + 1);
            assert.equal(line.text.slice(token.start, token.end), token.value);
            return [line.from + token.start, line.from + token.end, token.type.replace(/\./g, '_')];
        });
        assert.deepEqual(nodes(state), expected);
    }
});
