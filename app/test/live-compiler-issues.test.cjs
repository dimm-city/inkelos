const { it: test } = require('mocha');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
function fixture() {
    const filename = path.join(__dirname, '../renderer/liveCompiler.js'), realRequire = createRequire(filename);
    const handlers = new Map(), sent = [], selected = [], notified = [];
    const context = { exports: {}, console, setTimeout: () => 0, setInterval: () => 0, require(name) {
        if (name === 'electron') return { ipcRenderer: { on: (name, callback) => handlers.set(name, callback), send: (...args) => sent.push(args) } };
        if (name === './i18n.js') return { _: value => value };
        return realRequire(name);
    } };
    vm.runInNewContext(fs.readFileSync(filename, 'utf8'), context, { filename });
    const compiler = context.exports.LiveCompiler;
    compiler.setEvents({ resetting() {}, compilerBusyChanged() {}, errorsAdded: issues => notified.push(issues), selectIssue: issue => selected.push(issue) });
    compiler.setProject({ ready: true, mainInk: { filename: () => 'story.ink' }, files: [] });
    compiler.reload();
    const session = sent.find(message => message[0] === 'compile')[1].sessionId;
    return { compiler, selected, notified,
        errors: issues => handlers.get('play-generated-errors')({}, issues, session),
        next: () => handlers.get('next-issue')() };
}
test('the compiler owns issue ordering and keyboard cycling independently of a UI subscriber', () => {
    const f = fixture();
    const errors = Object.freeze([
        { type: 'TODO', lineNumber: 1 }, { type: 'WARNING', lineNumber: 2 },
        { type: 'RUNTIME ERROR', lineNumber: 5 }, { type: 'ERROR', lineNumber: 8 },
        { type: 'ERROR', lineNumber: 3 }, { type: 'RUNTIME WARNING', lineNumber: 4 }
    ]);
    f.errors(errors);
    const expected = [errors[4], errors[3], errors[2], errors[1], errors[5], errors[0]];
    assert.deepEqual(f.compiler.getIssues(), expected);
    assert.deepEqual(f.notified, [expected]);
    for (let i = 0; i < expected.length + 1; i++) f.next();
    assert.deepEqual(f.selected, [...expected, expected[0]]);
    assert.equal(errors[0].type, 'TODO');
});
