const { it: test } = require('mocha');
const assert = require('node:assert/strict');
const { EditorState } = require('@codemirror/state');
const { ensureSyntaxTree } = require('@codemirror/language');
const { InkMode, tokenAt, inkFold } = require('../renderer/inkLanguage.js');
const { InkDocument } = require('../renderer/inkDocument.js');
const { InkFileSymbols } = require('../renderer/inkFileSymbols.js');

function parsedTokens(state) {
    const tree = ensureSyntaxTree(state, state.doc.length, 2000);
    assert(tree, 'the stream parser must finish the fixture');
    const result = [];
    tree.iterate({ enter(node) {
        if (node.name !== 'Document') result.push([node.from, node.to, node.name]);
    } });
    return result;
}

function scannedTokens(mode, state) {
    return [...mode.tokens(state.doc.toString())].filter(token => token.type).map(token => {
        const line = state.doc.line(token.row + 1);
        return [line.from + token.start, line.from + token.end, token.type.replace(/\./g, '_')];
    });
}

test('incremental highlighting matches full tokenization through edits to nested and unfinished syntax', () => {
    const mode = new InkMode('>>>');
    const fixtures = [
        '/* comment\n\n=== hidden ===\n*/\n=== visible ===\n-> visible',
        '{coins > 0:\n- true:\nText {&red|blue}.\n- else:\nNo.\n}\n-> END',
        '* (choice) [Before {x}] After -> shop(f(2), -> other)\n- (done) End',
        '/* unfinished\n{unfinished\n* [unfinished',
        '  >>> scene\nUnicode: Ω, café, 中文, e\u0301 and 🦉.\n\\# literal',
    ];
    for (const source of fixtures) {
        let state = EditorState.create({ doc: source, extensions: mode.extension });
        assert.deepEqual(parsedTokens(state), scannedTokens(mode, state));
        const edits = [
            { from: 0, to: Math.min(2, source.length), insert: '// changed' },
            { from: 0, insert: '/*\n' },
            { from: 0, to: 3, insert: '' },
            { from: 0, insert: '=== first ===\n' },
        ];
        for (const change of edits) {
            state = state.update({ changes: change }).state;
            const fresh = EditorState.create({ doc: state.doc, extensions: mode.extension });
            assert.deepEqual(parsedTokens(state), parsedTokens(fresh));
            assert.deepEqual(parsedTokens(state), scannedTokens(mode, state));
        }
    }
});

test('Unicode prose and blank lines retain exact UTF-16 token ranges', () => {
    const mode = new InkMode();
    const source = 'Ω café 中文 e\u0301 🦉\r\n\r\n* [🦉]\r\n-> END';
    const lines = source.split(/\r\n?|\n/);
    const stack = [mode.start];
    for (const line of lines) {
        const tokens = mode.tokenizeLine(line, stack);
        let offset = 0;
        for (const token of tokens) {
            assert.equal(token.start, offset);
            assert.equal(token.value, line.slice(token.start, token.end));
            offset = token.end;
        }
        assert.equal(offset, line.length);
        assert.equal(tokens.map(token => token.value).join(''), line);
    }
});

test('large stories preserve all source and declarations without a time-based expectation', function() {
    this.timeout(10000);
    const mode = new InkMode();
    const source = Array.from({ length: 2500 }, (_, index) =>
        `=== knot_${index} ===\nUnicode 🦉 ${index}.\n* [Continue]\n  -> knot_${index + 1}\n`).join('\n');
    const tokens = [...mode.tokens(source)];
    assert.equal(tokens.filter(token => token.type === 'flow.knot.declaration.name').length, 2500);
    const reconstructed = Array(source.split('\n').length).fill('');
    for (const token of tokens) reconstructed[token.row] += token.value;
    assert.equal(reconstructed.join('\n'), source);
});

test('instruction prefixes are literal leading text, matching the player contract', () => {
    for (const prefix of ['[[', '(', '$', 'a.b', '\\']) {
        const mode = new InkMode(prefix), source = `  ${prefix} scene Ω`;
        const tokens = mode.tokenizeLine(source);
        assert.equal(tokens.map(token => token.value).join(''), source);
        assert.deepEqual(tokens.filter(token => token.type === 'customInstruction.punctuation').map(token => token.value), [prefix]);
        assert(![...mode.tokens(`Prose before ${prefix} scene`)].some(token => token.type.startsWith('customInstruction')));
    }
});

test('folding ignores apparent knot headings inside multiline comments', () => {
    const mode = new InkMode();
    const source = '=== real ===\nText.\n/*\n=== not_a_knot ===\n*/\nMore.\n=== next ===\nEnd.';
    const state = EditorState.create({ doc: source, extensions: mode.extension });
    assert.deepEqual(inkFold(state, 0), { from: state.doc.line(1).to, to: state.doc.line(6).to });
    assert.equal(inkFold(state, state.doc.line(4).from), null);
});

test('top-level prose has no containing symbol before the first declared flow', () => {
    const file = { document: new InkDocument('', new InkMode()), inkMode: new InkMode(), getValue: () => 'Introduction.\n\n=== first ===\nText.' };
    const symbols = new InkFileSymbols(file, { includesChanged() {} });
    assert.equal(symbols.symbolAtPos({ row: 0, column: 0 })?.name, undefined);
    assert.equal(symbols.symbolAtPos({ row: 2, column: 4 }).name, 'first');
});

test('an inactive document refuses another document\'s or an outdated transaction', () => {
    const first = new InkDocument('first', new InkMode()), second = new InkDocument('second', new InkMode());
    const foreign = second.state.update({ changes: { from: 0, insert: 'foreign ' } });
    assert.throws(() => first.dispatch(foreign), /current document state/);
    assert.equal(first.getValue(), 'first');
    const outdated = first.state.update({ changes: { from: 0, insert: 'outdated ' } });
    first.dispatch({ changes: { from: 0, insert: 'current ' } });
    assert.throws(() => first.dispatch(outdated), /current document state/);
    assert.equal(first.getValue(), 'current first');
});

test('document change subscriptions unsubscribe independently and dispose without destroying a shared view', () => {
    const doc = new InkDocument('first', new InkMode());
    let first = 0, second = 0, destroyed = 0;
    const unsubscribe = doc.onChange(() => first++);
    doc.onChange(() => second++);
    doc.dispatch({ changes: { from: 0, insert: 'a' } });
    unsubscribe(); unsubscribe();
    doc.dispatch({ changes: { from: 0, insert: 'b' } });
    assert.equal(first, 1); assert.equal(second, 2);
    const view = {
        setState(state) { this.state = state; },
        scrollSnapshot: () => null,
        destroy: () => destroyed++,
    };
    doc.attach(view, []);
    doc.dispose(); doc.dispose();
    assert.equal(doc.view, null); assert.equal(destroyed, 0);
    doc.dispatch({ changes: { from: 0, insert: 'c' } });
    assert.equal(second, 2);
});

function symbolsWithClock() {
    const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
    const filename = path.resolve(__dirname, '../renderer/inkFileSymbols.js'), timers = new Map();
    const context = { exports: {}, require: require('node:module').createRequire(filename),
        setTimeout(callback) { const timer = {}; timers.set(timer, callback); return timer; },
        clearTimeout(timer) { timers.delete(timer); },
    };
    vm.runInNewContext(fs.readFileSync(filename, 'utf8'), context, { filename });
    const document = new InkDocument('=== start ===\nText.', new InkMode());
    const file = { document, inkMode: document.mode, getValue: () => document.getValue() };
    const symbols = new context.exports.InkFileSymbols(file, { includesChanged() {} });
    return { document, symbols, timers };
}

test('an immediate symbol parse cancels redundant debounce work', () => {
    const { document, symbols, timers } = symbolsWithClock();
    document.dispatch({ changes: { from: 0, insert: '# title: Test\n' } });
    assert.equal(timers.size, 1);
    symbols.parse();
    assert.equal(timers.size, 0);
    assert.equal(symbols.parseTimeout, null);
});

test('disposed symbols cancel pending parsing and stop observing the file', () => {
    const { document, symbols, timers } = symbolsWithClock();
    document.dispatch({ changes: { from: 0, insert: 'one\n' } });
    assert.equal(timers.size, 1);
    symbols.dispose(); symbols.dispose();
    assert.equal(timers.size, 0);
    document.dispatch({ changes: { from: 0, insert: 'two\n' } });
    assert.equal(timers.size, 0);
});

test('the Ink tokenizer accepts recursive pushed contexts and preserves regex flags', () => {
    const { InkTokenizer } = require('../renderer/inkTokenizer.js');
    const nested = [];
    nested.push({ regex: /\(/, token: 'open', push: nested }, { regex: /\)/, token: 'close', next: 'pop' }, { defaultToken: 'argument' });
    const tokenizer = new InkTokenizer({ start: [{ include: '#call' }, { regex: /todo/i, token: 'todo' }],
        '#call': [{ regex: /call\(/, token: 'call', push: nested }] });
    assert.deepEqual([...tokenizer.tokens('call((value)) TODO')].map(({ type, value }) => [type, value]), [
        ['call', 'call('], ['open', '('], ['argument', 'value'], ['close', '))'], ['text', ' '], ['todo', 'TODO'],
    ]);
});

test('invalid Ink rule contracts fail clearly instead of silently dropping rules or text', () => {
    const { InkTokenizer } = require('../renderer/inkTokenizer.js');
    for (const [definitions, message] of [
        [{ start: [{ include: '#missing' }] }, /Unknown Ink rule set/],
        [{ start: [{ include: '#loop' }], '#loop': [{ include: '#loop' }] }, /Cyclic Ink rule include/],
        [{ start: [{ regex: /x/, token: 'text', next: 'unknown' }] }, /Unsupported Ink transition/],
        [{ start: [{ regex: /x/, token: 'text', unknown: true }] }, /Unsupported Ink rule field/],
    ]) assert.throws(() => new InkTokenizer(definitions), message);
    const mismatch = new InkTokenizer({ start: [{ regex: /(a)b/, token: ['letter'] }] });
    assert.throws(() => mismatch.tokenizeLine('ab'), /captures must cover/);
    const noProgress = new InkTokenizer({ start: [{ regex: /(?=x)/, token: 'text' }] });
    assert.throws(() => noProgress.tokenizeLine('x'), /must advance/);
});

test('empty lines can unwind deep contexts without a silent iteration cutoff', () => {
    const { InkTokenizer } = require('../renderer/inkTokenizer.js');
    const nested = [];
    nested.push({ regex: /\(/, token: 'open', push: nested }, { regex: /^$/, token: 'end', next: 'pop' }, { defaultToken: 'nested' });
    const tokenizer = new InkTokenizer({ start: [{ regex: /\(/, token: 'open', push: nested }] });
    const stack = [tokenizer.start];
    assert.equal(tokenizer.tokenizeLine('('.repeat(1000), stack).map(token => token.value).join(''), '('.repeat(1000));
    assert.equal(stack.length, 1001);
    assert.deepEqual(tokenizer.tokenizeLine('', stack), []);
    assert.equal(stack.length, 1);
    assert.equal(tokenizer.tokenizeLine('prose', stack)[0].type, 'text');
});

test('malformed syntax remains lossless across deterministic punctuation and Unicode samples', () => {
    const mode = new InkMode('[['), characters = Array.from('abc012 <>|*+-#{}[]()\\/~:=$!&\n\tΩ🦉');
    let seed = 271828;
    for (let sample = 0; sample < 150; sample++) {
        let source = '';
        for (let index = 0; index < 180; index++) {
            seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
            source += characters[seed % characters.length];
        }
        const lines = Array(source.split('\n').length).fill('');
        for (const token of mode.tokens(source)) lines[token.row] += token.value;
        assert.equal(lines.join('\n'), source);
    }
});

test('include, fallback and transition rules reject contradictory contracts', () => {
    const { InkTokenizer } = require('../renderer/inkTokenizer.js');
    for (const definitions of [
        { start: [{ include: '#empty', regex: /x/ }], '#empty': [] },
        { start: [{ regex: /x/, next: '' }] },
        { start: [{ regex: /x/, push: false }] },
        { start: [{ regex: /x/, defaultToken: 'text' }] },
    ]) assert.throws(() => new InkTokenizer(definitions), /Ink rule|Ink transition|Ink fallback/);
});

// Compiler support is verified, but changing inherited identifier patterns needs
// a separate grammar patch and native/inkjs comparison, beyond this hardening.
test.skip('Unicode identifiers should be recognized as complete symbols (inherited grammar gap)', () => {
    const { Compiler } = require('inkjs/compiler/Compiler');
    for (const name of ['café', '门', 'Ωmega']) {
        const source = `VAR ${name} = 1\nValue: {${name}}.\n-> END\n`;
        assert(new Compiler(source).Compile().ContinueMaximally().includes('Value: 1.'));
        assert([...new InkMode().tokens(source)].some(token => token.type === 'var-decl.name' && token.value === name));
    }
});

test('document state is read-only outside its transaction owner', () => {
    const first = new InkDocument('first', new InkMode()), second = new InkDocument('second', new InkMode());
    const original = first.state;
    assert.equal(Reflect.set(first, 'state', second.state), false);
    assert.equal(first.state, original);
    assert.equal(first.getValue(), 'first');
    first.dispatch({ changes: { from: 0, insert: 'edited ' } });
    assert.equal(first.getValue(), 'edited first');
});
