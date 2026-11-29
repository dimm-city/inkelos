const { it: test, afterEach } = require('mocha');
const assert = require('node:assert/strict');
const { CompletionContext } = require('@codemirror/autocomplete');
const { InkMode } = require('../renderer/inkLanguage.js');
const { InkDocument } = require('../renderer/inkDocument.js');
const { InkFileSymbols } = require('../renderer/inkFileSymbols.js');
const { inkCompleter } = require('../renderer/inkCompleter.js');
const files = [], previous = inkCompleter.inkFiles;
afterEach(() => {
    inkCompleter.inkFiles = previous;
    for (const file of files.splice(0)) { file.symbols.dispose(); file.document.dispose(); }
});
const declarations = 'VAR coins = 2\nCONST LIMIT = 10\nLIST Gear = rope, key\nEXTERNAL sound(id)\n';
function file(source, name = 'main.ink') {
    const mode = new InkMode(), document = new InkDocument(source.replace('¦', ''), mode);
    const file = { document, inkMode: mode, getValue: () => document.getValue(), relativePath: () => name };
    file.symbols = new InkFileSymbols(file, { includesChanged() {} }); file.symbols.parse(); files.push(file);
    return file;
}
function complete(source, other = [], explicit = true) {
    const main = file(source);
    inkCompleter.inkFiles = [main, ...other.map(([name, source]) => file(source, name))];
    return inkCompleter.complete(new CompletionContext(main.document.state, source.indexOf('¦'), explicit));
}
const labels = result => result ? result.options.map(option => option.label) : [];

test('bare and partial diverts offer declared destinations and endings, never keywords, prose or broken references', () => {
    for (const tail of ['-> ¦', '-> sh¦', '<- ¦']) {
        const result = labels(complete(declarations + 'A lantern glows.\n-> broken\n=== shop ===\n' + tail));
        assert(result.includes('shop')); assert(result.includes('END')); assert(result.includes('DONE'));
        for (const wrong of ['VAR', 'INCLUDE', 'coins', 'lantern', 'broken', 'sound']) assert(!result.includes(wrong), wrong);
    }
});
test('prose vocabulary stays separate from Ink declarations and expressions', () => {
    const result = labels(complete(declarations + 'A lantern glows.\n=== shop ===\nLan¦'));
    assert(result.includes('lantern'));
    for (const wrong of ['VAR', 'END', 'LIST_COUNT', 'coins', 'shop']) assert(!result.includes(wrong), wrong);
    const blank = labels(complete(declarations + '\n¦'));
    assert(blank.includes('INCLUDE')); assert(blank.includes('VAR')); assert(!blank.includes('LIST_COUNT'));
});
test('comments, tags, TODO messages, declaration names and quoted strings do not show code completions', () => {
    for (const text of ['// co¦', '/* unfinished\nco¦', '# speaker: co¦', 'TODO co¦', 'VAR co¦', '=== co¦', '~ coins = "co¦']) {
        assert.equal(complete(declarations + text), null, text);
    }
});
test('logic and inline expressions offer symbols and callable signatures without prose or declaration keywords', () => {
    for (const tail of ['~ co¦', '{co¦', '* {co¦']) {
        const result = complete(declarations + 'A lantern glows.\n=== function double(x) ===\n~ return x * 2\n=== shop ===\n' + tail);
        const names = labels(result);
        for (const wanted of ['coins', 'LIMIT', 'Gear', 'Gear.key', 'double', 'sound', 'RANDOM', 'READ_COUNT', 'true']) assert(names.includes(wanted), wanted + ' in ' + tail);
        for (const wrong of ['VAR', 'INCLUDE', 'lantern', 'END']) assert(!names.includes(wrong), wrong);
        assert.match(result.options.find(option => option.label === 'double').detail, /x/);
        assert.match(result.options.find(option => option.label === 'RANDOM').detail, /min.*max/);
    }
});
test('parameters and preceding temps are scoped to the current flow, including across included files', () => {
    const result = labels(complete(declarations + '=== function cost(price) ===\n~ temp tax = 2\n~ price = price + ta¦\n~ temp future = 1\n=== elsewhere(other) ===\n~ temp hidden = 3', [['chapter.ink', '=== remote(secret) ===\n~ temp remote_local = 1\n-> END']]));
    for (const wanted of ['price', 'tax', 'coins']) assert(result.includes(wanted), wanted);
    for (const wrong of ['other', 'future', 'hidden', 'secret', 'remote_local']) assert(!result.includes(wrong), wrong);
});
test('cross-file destinations are qualified and functions stay out of the divert menu', () => {
    const result = labels(complete('=== home ===\n-> ¦', [['chapter.ink', '=== city ===\n= market\n* (buy) Buy\n-> END\n=== function price(x) ===\n~ return x']]));
    for (const wanted of ['city', 'city.market', 'city.market.buy']) assert(result.includes(wanted), wanted);
    for (const wrong of ['market', 'buy', 'price']) assert(!result.includes(wrong), wrong);
});
test('include completion offers loaded project paths instead of symbols', () => {
    assert.deepEqual(labels(complete('INCLUDE ch¦', [['chapters/shop.ink', '=== shop ===\n-> END']])), ['chapters/shop.ink']);
});
test('completion sees unsaved declarations immediately and replaces the whole dotted Unicode name', () => {
    const source = 'VAR 状態 = 1\n=== 门 ===\n= 入口\n-> 门.入¦', main = file(source);
    inkCompleter.inkFiles = [main];
    main.document.dispatch({ changes: { from: 0, insert: 'VAR fresh = 1\n' } });
    const pos = main.document.state.doc.length;
    const result = inkCompleter.complete(new CompletionContext(main.document.state, pos, true));
    assert(labels(result).includes('门.入口')); assert.equal(result.from, pos - '门.入'.length);
    assert(result.validFor.test('门.入'));
    main.document.dispatch({ changes: { from: pos - '-> 门.入'.length, to: pos, insert: '~ fr' } });
    assert(labels(inkCompleter.complete(new CompletionContext(main.document.state, main.document.state.doc.length, true))).includes('fresh'));
});

test('local names shadow globals and retain their parameter identity', () => {
    const result = complete(declarations + '=== scene(coins) ===\n~ co¦');
    assert.match(result.options.find(option => option.label === 'coins').detail, /Parameter/);
});
test('initializers offer literal-compatible values and temp declarations do not suggest new names', () => {
    const names = labels(complete(declarations + 'VAR ready = tr¦'));
    for (const wanted of ['true', 'false', 'LIMIT', 'Gear.key']) assert(names.includes(wanted), wanted);
    for (const wrong of ['coins', 'RANDOM', 'VAR', 'END']) assert(!names.includes(wrong), wrong);
    assert.equal(complete(declarations + '=== scene ===\n~ temp co¦'), null);
});
test('destination-valued variables and typed target parameters can be diverted to', () => {
    const names = labels(complete('VAR next = -> home\n=== home(-> destination) ===\n-> ¦'));
    assert(names.includes('next')); assert(names.includes('destination'));
});

test('top-level temps stay local to the current file and do not appear before declaration', () => {
    const names = labels(complete('~ temp nearby = 1\n~ ne¦\n~ temp later = 2', [['chapter.ink', '~ temp remote = 1']]));
    assert(names.includes('nearby')); assert(!names.includes('later')); assert(!names.includes('remote'));
});
