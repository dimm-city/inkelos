const { it: test } = require('mocha');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { EditorState } = require('@codemirror/state');
const { ensureSyntaxTree } = require('@codemirror/language');
const { CompletionContext } = require('@codemirror/autocomplete');
const { Compiler, InkParser } = require('inkjs/compiler/Compiler');
const { Story } = require('inkjs');
const { InkMode, tokenAt, inkFold } = require('../renderer/inkLanguage.js');
const { InkDocument } = require('../renderer/inkDocument.js');
const { InkFileSymbols } = require('../renderer/inkFileSymbols.js');
const { inkCompleter } = require('../renderer/inkCompleter.js');

const accepted = ['café', '门', 'Ωmega', 'Привет', '한국', 'Հայ', 'שלום', 'عربي', '2doors', 'x×', 'x\u05b0', 'x\u058f'];
const kana = ['かな', 'カナ', 'x\u3041', 'x\u3096', 'x\u30a0', 'x\u30fc'];
const rejected = ['123', 'cafe\u0301', 'हिन्दी', 'a🦉', 'x\u0374', 'x\u0378', 'x\u0482', 'x\u0559',
    'x\u3040', 'x\u3097', 'x\u3099', 'x\u309f', 'x\u30fd', 'x\u30ff'];
const mode = new InkMode();
const sourceFor = name => `VAR ${name} = 1\nValue: {${name}}.\n-> END\n`;
const stateFor = source => EditorState.create({ doc: source, extensions: mode.extension });
function symbolsFor(source) {
    const document = new InkDocument(source, mode), file = { document, inkMode: mode, getValue: () => document.getValue() };
    file.symbols = new InkFileSymbols(file, { includesChanged() {} }); file.symbols.parse();
    return file;
}
test('bundled compilers retain their documented identifier support and accepted JSON plays in inkjs', function() {
    // This checks 64 native compiler launches; hosted Macs can exceed 20s.
    // Each compiler invocation still has its own five-second timeout below.
    this.timeout(60000);
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'inky-unicode-'));
    const binary = { linux: 'inklecate_linux', darwin: 'inklecate_mac', win32: 'inklecate_win.exe' }[process.platform];
    const artifacts = ['', 'inkjs-compatible'].map(variant => {
        const filename = path.join(__dirname, '../main-process/ink', variant, binary);
        return { variant: variant || 'native', filename, sha256: createHash('sha256').update(fs.readFileSync(filename)).digest('hex') };
    });
    const report = { platform: process.platform, runtimeInkVersion: Story.inkVersionCurrent,
        artifacts: artifacts.map(({ variant, sha256 }) => ({ variant, sha256 })), names: [] }, failures = [];
    try {
        for (const [names, expected] of [[accepted, true], [rejected, false], [kana, false]]) for (const name of names) {
            const source = sourceFor(name), compiler = new Compiler(source, { errorHandler() {} });
            const result = { name, inkjs: {}, native: [] }; report.names.push(result);
            let story; try { story = compiler.Compile(); } catch (error) { result.inkjs.exception = error.message; }
            result.inkjs.accepted = !!story && compiler.errors.length === 0;
            result.inkjs.errors = compiler.errors;
            if (result.inkjs.accepted !== expected) failures.push(`inkjs ${name}: expected ${expected}`);
            if (result.inkjs.accepted && !story.ContinueMaximally().includes('Value: 1.')) failures.push(`inkjs ${name}: incorrect output`);
            fs.writeFileSync(path.join(root, 'story.ink'), source);
            for (const artifact of artifacts) {
                const output = path.join(root, 'story.json'); fs.rmSync(output, { force: true });
                const run = spawnSync(artifact.filename,
                    ['-o', output, path.join(root, 'story.ink')], { encoding: 'utf8', timeout: 5000 });
                const compiled = { variant: artifact.variant, accepted: run.status === 0 && fs.existsSync(output),
                    status: run.status, diagnostics: run.stdout + run.stderr, error: run.error?.message };
                result.native.push(compiled);
                // The bundled macOS artifact has current Ink's kana tables. The
                // Linux/Windows binaries and inkjs 2.4 compiler predate them.
                const nativeExpected = expected || (kana.includes(name) && process.platform === 'darwin');
                if (run.error || compiled.accepted !== nativeExpected) failures.push(`${artifact.variant} ${name}: expected ${nativeExpected}`);
                if (compiled.accepted) try {
                    const json = JSON.parse(fs.readFileSync(output, 'utf8').replace(/^\uFEFF/, ''));
                    compiled.inkVersion = json.inkVersion;
                    compiled.runtimeOutput = new Story(json).ContinueMaximally();
                    if (!compiled.runtimeOutput.includes('Value: 1.')) failures.push(`${artifact.variant} ${name}: incorrect runtime output`);
                } catch (error) { failures.push(`${artifact.variant} ${name}: ${error.message}`); }
            }
        }
        if (process.env.INKY_TEST_ARTIFACTS) {
            fs.mkdirSync(process.env.INKY_TEST_ARTIFACTS, { recursive: true });
            fs.writeFileSync(path.join(process.env.INKY_TEST_ARTIFACTS, `identifier-compilers-${process.platform}.json`), JSON.stringify(report, null, 2));
        }
        assert.deepEqual(failures, [], JSON.stringify(report, null, 2));
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
test('shared identifier characters match the compiler BMP table plus current Ink kana ranges exactly', () => {
    const { identifier } = require('../renderer/inkIdentifiers.js');
    const pattern = new RegExp(`^${identifier}$`), characters = new InkParser('').identifierCharSet.set;
    for (let point = 0; point <= 0xffff; point++) {
        const character = String.fromCharCode(point);
        const currentInkKana = (point >= 0x3041 && point <= 0x3096) || (point >= 0x30a0 && point <= 0x30fc);
        assert.equal(pattern.test(`x${character}x`), characters.has(character) || currentInkKana, `U+${point.toString(16)}`);
    }
});
test('accepted names are whole declaration symbols; rejected and purely numeric names are never whole symbols', () => {
    for (const [names, expected] of [[[...accepted, ...kana], true], [rejected, false]]) for (const name of names) {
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
test('current Ink kana names retain flow positions, folds, target completion and incremental highlighting', () => {
    const source = '-> かな.カナ\n=== かな ===\n= カナ\nA story.\n-> END';
    const file = symbolsFor(source), previous = inkCompleter.inkFiles; inkCompleter.inkFiles = [file];
    try {
        const knot = file.symbols.getSymbols()['かな'], stitch = knot.innerSymbols['カナ'];
        assert.equal(knot.row, 1); assert.equal(knot.column, 4); assert.equal(stitch.row, 2); assert.equal(stitch.column, 2);
        assert.equal(file.symbols.symbolAtPos({ row: 3, column: 0 }), stitch);
        let state = stateFor(source);
        assert.equal(tokenAt(state, 5).value, 'かな.カナ');
        assert.deepEqual(inkFold(state, state.doc.line(2).from), { from: state.doc.line(2).to, to: state.doc.line(5).to });
        const prefix = '-> かな.カ', result = inkCompleter.complete(new CompletionContext(stateFor(prefix), prefix.length, false));
        assert.equal(result.from, 3); assert(result.options.some(option => option.label === 'かな.カナ')); assert(result.validFor.test('かな.カ'));
        state = state.update({ changes: { from: source.indexOf('かな'), to: source.indexOf('かな') + 2, insert: 'ぁゖ' } }).state;
        assert.equal(tokenAt(state, 5).value, 'ぁゖ.カナ');
        assert.equal(tokenAt(state, 5).value, tokenAt(stateFor(state.doc.toString()), 5).value);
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
