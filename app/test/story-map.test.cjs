const assert = require('node:assert/strict');
const { it: test } = require('mocha');
const { undo, redo } = require('@codemirror/commands');
const { InkMode } = require('../renderer/inkLanguage');
const { InkDocument } = require('../renderer/inkDocument');
const { InkFileSymbols } = require('../renderer/inkFileSymbols');
const { buildStoryMap, retargetConnection, addConnection, addKnot } = require('../renderer/storyMapModel');
const { Compiler } = require('inkjs/full');

function file(name, source) {
    const inkMode = new InkMode(''), document = new InkDocument(source, inkMode);
    const result = { inkMode, document, relativePath: () => name, getValue: () => document.getValue() };
    result.symbols = new InkFileSymbols(result, { includesChanged() {} });
    return result;
}
function project(sources, action) {
    const files = Object.entries(sources).map(([name, source]) => file(name, source));
    try { return action(files); } finally { for (const file of files) { file.symbols.dispose(); file.document.dispose(); } }
}
const node = (model, path) => model.nodes.find(node => node.path === path);
const run = (command, doc) => command({ state: doc.state, dispatch: transaction => doc.dispatch(transaction) });

test('story and section artwork edits are ordinary Ink tags, preserve source and support undo', () => project({
    'main.ink': '# title: Image test\n-> room\n=== room ===\n# unrelated: keep\nA quiet room.\n-> END\n'
}, files => {
    const { updateImageProperties } = require('../renderer/storyMapModel');
    const original = files[0].getValue();
    updateImageProperties(files, node(buildStoryMap(files), ''), { background: 'media/city.png' });
    updateImageProperties(files, node(buildStoryMap(files), 'room'), { image: 'media/room.png', alt: 'A room #1 {quiet}.', scene_description: 'A quiet room.' });
    const runtime = new Compiler(files[0].getValue()).Compile();
    assert(runtime.globalTags.includes('background: media/city.png'));
    assert(runtime.TagsForContentAtPath('room').includes('IMAGE: media/room.png'));
    assert(runtime.TagsForContentAtPath('room').includes('ALT: A room #1 {quiet}.'));
    assert(files[0].getValue().includes('# unrelated: keep\nA quiet room.\n-> END'));
    assert.equal(node(buildStoryMap(files), 'room').images.image, 'media/room.png');
    assert(run(undo, files[0].document)); assert(run(undo, files[0].document));
    assert.equal(files[0].getValue(), original);
    const stale = node(buildStoryMap(files), 'room');
    files[0].document.dispatch({ changes: { from: 0, insert: '// source changed\n' } });
    assert.throws(() => updateImageProperties(files, stale, { image: 'media/room.png' }), /changed/i);
}));

test('image properties preserve inline metadata and remove duplicate image tags on stitches', () => project({
    'main.ink': '-> room.entry\n=== room ===\n= entry\n# unrelated: keep # IMAGE: media/old.png # ALT: Old view.\n# IMAGE: media/last.png\nText.\n-> END\n'
}, files => {
    const { updateImageProperties } = require('../renderer/storyMapModel');
    let section = node(buildStoryMap(files), 'room.entry');
    assert.equal(section.images.image, 'media/last.png');
    updateImageProperties(files, section, { image: 'media/new.png' });
    const runtime = new Compiler(files[0].getValue()).Compile();
    const tags = runtime.TagsForContentAtPath('room.entry');
    assert.equal(tags.filter(tag => tag.startsWith('IMAGE:')).length, 1);
    assert(tags.includes('unrelated: keep ')); assert(tags.includes('ALT: Old view.'));
    section = node(buildStoryMap(files), 'room.entry');
    updateImageProperties(files, section, { image: '' });
    assert.equal(node(buildStoryMap(files), 'room.entry').images.image, '');
    new Compiler(files[0].getValue()).Compile();
}));

test('image tags can be added to a final section header without a trailing newline', () => project({
    'main.ink': '-> room\n=== room ==='
}, files => {
    const { updateImageProperties } = require('../renderer/storyMapModel');
    updateImageProperties(files, node(buildStoryMap(files), 'room'), { image: 'media/room.png' });
    assert(files[0].getValue().includes('=== room ===\n# IMAGE: media/room.png\n'));
    new Compiler(files[0].getValue()).Compile();
}));

test('Story Map indexes real Unicode knots and stitches across files without changing source', () => project({
    'main.ink': 'INCLUDE market.ink\n-> 城市\n/*\n=== fake ===\n-> missing\n*/\n=== 城市 ===\n= plaza\nA lamp.\n-> shop\n',
    'market.ink': '=== shop ===\n-> END\n'
}, files => {
    const original = files.map(file => file.getValue()), graph = buildStoryMap(files);
    assert(node(graph, '城市')); assert(node(graph, '城市.plaza')); assert(!node(graph, 'fake'));
    const connection = graph.connections.find(edge => edge.destination === 'shop');
    assert.equal(connection.source, node(graph, '城市.plaza').id);
    assert.equal(connection.target, node(graph, 'shop').id);
    assert.deepEqual(files.map(file => file.getValue()), original);
}));

test('connections distinguish tunnels, threads, target values and unresolved destinations', () => project({
    'main.ink': 'VAR next = -> shop\n-> start\n=== start ===\n-> shop(-> start) ->\n<- options\n-> next\n-> missing\n=== shop(-> target) ===\n-> target\n=== options ===\n-> DONE\n'
}, files => {
    const graph = buildStoryMap(files);
    assert.equal(graph.connections.filter(edge => edge.destination === 'start').length, 1, 'argument values are not transitions');
    assert.equal(graph.connections.find(edge => edge.destination === 'shop').kind, 'Tunnel');
    assert.equal(graph.connections.find(edge => edge.destination === 'options').kind, 'Thread');
    assert.equal(graph.connections.find(edge => edge.destination === 'next').resolution, 'dynamic');
    assert.equal(graph.connections.find(edge => edge.destination === 'target').resolution, 'dynamic');
    assert.equal(graph.connections.find(edge => edge.destination === 'missing').resolution, 'unresolved');
}));

test('a local gather resolves inside its containing stitch rather than a different knot', () => project({
    'main.ink': '-> first\n=== first ===\n= room\n- (again) Hello.\n* [Repeat] -> again\n=== again ===\n-> END\n'
}, files => {
    const graph = buildStoryMap(files), edge = graph.connections.find(edge => edge.destination === 'again');
    assert.equal(edge.target, node(graph, 'first.room').id);
}));

test('retargeting changes one occurrence, preserves arguments/comments/CRLF and shares undo history', () => project({
    'main.ink': '-> start\r\n=== start ===\r\n* [One] -> old(2) // keep\r\n* [Two] -> old(3)\r\n=== old(x) ===\r\n-> END\r\n=== newer(x) ===\r\n-> END\r\n'
}, files => {
    const graph = buildStoryMap(files), doc = files[0].document, original = files[0].getValue();
    retargetConnection(files, graph.connections.find(edge => edge.destination === 'old'), node(graph, 'newer').id);
    assert(files[0].getValue().includes('* [One] -> newer(2) // keep\r\n* [Two] -> old(3)'));
    assert(run(undo, doc)); assert.equal(files[0].getValue(), original);
    assert(run(redo, doc)); assert.equal(buildStoryMap(files).connections.filter(edge => edge.destination === 'newer').length, 1);
    new Compiler(files[0].getValue()).Compile();
}));

test('a stale connection cannot overwrite source edited since it was selected', () => project({
    'main.ink': '-> start\n=== start ===\n-> old\n=== old ===\n-> END\n=== newer ===\n-> END\n'
}, files => {
    const graph = buildStoryMap(files), edge = graph.connections.find(edge => edge.destination === 'old');
    files[0].document.dispatch({ changes: { from: edge.from, to: edge.to, insert: 'newer' } });
    const current = files[0].getValue();
    assert.throws(() => retargetConnection(files, edge, node(graph, 'newer').id), /changed/i);
    assert.equal(files[0].getValue(), current);
}));

test('new graph choices compile, execute and undo without changing another knot', () => project({
    'main.ink': '-> start\n=== start ===\nA lamp.\n-> END\n=== market ===\nMarket.\n-> END\n'
}, files => {
    const original = files[0].getValue(), graph = buildStoryMap(files);
    addConnection(files, node(graph, 'start').id, node(graph, 'market').id, { kind: 'choice', text: 'Go to market' });
    const story = new Compiler(files[0].getValue()).Compile();
    while (story.canContinue) story.Continue();
    assert.equal(story.currentChoices[0].text, 'Go to market');
    story.ChooseChoiceIndex(0); assert.equal(story.Continue().trim(), 'Market.');
    assert(files[0].getValue().endsWith('=== market ===\nMarket.\n-> END\n'));
    assert(run(undo, files[0].document)); assert.equal(files[0].getValue(), original);
}));

test('graph edits reject invalid choice text and parameterized destinations without modifying files', () => project({
    'main.ink': '-> start\n=== start ===\n-> END\n=== needs_arg(x) ===\n-> END\n'
}, files => {
    const original = files[0].getValue(), graph = buildStoryMap(files);
    assert.throws(() => addConnection(files, node(graph, 'start').id, node(graph, 'needs_arg').id, { kind: 'choice', text: 'Go' }), /parameter/i);
    assert.throws(() => addConnection(files, node(graph, 'start').id, node(graph, 'start').id, { kind: 'choice', text: 'bad\n-> END' }), /single line/i);
    assert.equal(files[0].getValue(), original);
}));

test('adding a knot creates ordinary editable Ink and refuses duplicate or invalid identifiers', () => project({
    'main.ink': '-> END\n'
}, files => {
    addKnot(files, '城市'); assert(node(buildStoryMap(files), '城市'));
    assert.throws(() => addKnot(files, '城市'), /exists/i);
    assert.throws(() => addKnot(files, 'not valid'), /name/i);
    new Compiler(files[0].getValue()).Compile();
}));

test('adding a graph choice preserves a final END comment and exposes the choice at runtime', () => project({
    'main.ink': '-> start\n=== start ===\nA lamp.\n-> END // keep this note\n=== market ===\nMarket.\n-> END\n'
}, files => {
    const graph = buildStoryMap(files);
    addConnection(files, node(graph, 'start').id, node(graph, 'market').id, {kind:'choice',text:'Visit'});
    assert(files[0].getValue().includes('// keep this note'));
    const story = new Compiler(files[0].getValue()).Compile(); while(story.canContinue)story.Continue();
    assert.equal(story.currentChoices[0]?.text, 'Visit');
}));

test('a new divert replaces a simple existing exit and preserves its comment', () => project({
    'main.ink': '-> start\n=== start ===\n-> END // exit\n=== market ===\nMarket.\n-> END\n'
}, files => {
    const graph = buildStoryMap(files);
    addConnection(files, node(graph, 'start').id, node(graph, 'market').id, {kind:'divert'});
    assert(files[0].getValue().includes('-> market // exit'));
    const story = new Compiler(files[0].getValue()).Compile();assert.equal(story.Continue().trim(),'Market.');
}));

test('adding a choice refuses to silently bypass an existing unconditional transition', () => project({
    'main.ink': '-> start\n=== start ===\n-> market\n=== market ===\nMarket.\n-> END\n'
}, files => {
    const graph = buildStoryMap(files), original=files[0].getValue();
    assert.throws(()=>addConnection(files,node(graph,'start').id,node(graph,'market').id,{kind:'choice',text:'Visit'}),/already.*transition/i);
    assert.equal(files[0].getValue(),original);
}));

test('a new whole-section divert cannot silently attach to only the last choice branch', () => project({
    'main.ink': '-> start\n=== start ===\n* [One] -> home\n* [Two] -> home\n=== home ===\n-> END\n'
}, files => {
    const graph=buildStoryMap(files),original=files[0].getValue();
    assert.throws(()=>addConnection(files,node(graph,'start').id,node(graph,'home').id,{kind:'divert'}),/choices/i);
    assert.equal(files[0].getValue(),original);
}));

test('visual text fields expose content, preserve structure and share the source undo history', () => project({
    'main.ink':'VAR coins = 2\n-> start\n=== start ===\nA lamp glows.\nCoins: {coins}. # speaker: Narrator\n* [Leave] -> home\n=== home ===\nHome.\n-> END\n'
}, files => {
    const { updateTextContent } = require('../renderer/storyMapModel');
    const graph=buildStoryMap(files),start=node(graph,'start'),original=files[0].getValue();
    assert.equal(start.textBlocks[0].text,'A lamp glows.\nCoins: {coins}.');
    updateTextContent(files,start.textBlocks[0],'A blue lamp glows.\nCoins: {coins}.');
    assert(files[0].getValue().includes('# speaker: Narrator\n* [Leave] -> home\n=== home ==='));
    assert(run(undo,files[0].document));assert.equal(files[0].getValue(),original);
    assert.throws(()=>updateTextContent(files,buildStoryMap(files).nodes.find(n=>n.path==='start').textBlocks[0],'=== replacement ==='),/structure/i);
}));

test('a knot property rename updates same-file static references and is one undo operation', () => project({
    'main.ink':'-> start\n=== start ===\n* [Visit] -> market\n=== market ===\nMarket.\n-> END\n'
}, files => {
    const { renameSection }=require('../renderer/storyMapModel');
    const graph=buildStoryMap(files),original=files[0].getValue();
    renameSection(files,node(graph,'market'),'shop');
    assert(files[0].getValue().includes('* [Visit] -> shop\n=== shop ==='));
    new Compiler(files[0].getValue()).Compile();
    assert(run(undo,files[0].document));assert.equal(files[0].getValue(),original);
}));

test('property renaming refuses ambiguous logic references and leaves source untouched', () => project({
    'main.ink':'-> start\n=== start ===\n{market: Been here.}\n-> market\n=== market ===\nMarket.\n-> END\n'
}, files => {
    const { renameSection }=require('../renderer/storyMapModel');
    const graph=buildStoryMap(files),original=files[0].getValue();
    assert.throws(()=>renameSection(files,node(graph,'market'),'shop'),/source/i);
    assert.equal(files[0].getValue(),original);
}));

test('choice rows retain menu text and associate each explicit exit with the correct branch', () => project({
    'main.ink':'-> start\n=== start ===\n* [Visit market]\n    -> home\n+ (wait) {true} Wait[for dawn]After selection. -> home\n=== home ===\n-> END\n'
}, files => {
    const original=files[0].getValue(), graph=buildStoryMap(files), choices=node(graph,'start').choices;
    assert.deepEqual(choices.map(choice=>choice.label),['Visit market','Waitfor dawn']);
    const exits=graph.connections.filter(edge=>edge.source===node(graph,'start').id);
    assert.equal(exits.length,2);assert.notEqual(exits[0].choiceId,exits[1].choiceId);
    for(let i=0;i<2;i++) assert.equal(exits[i].choiceId,choices[i].id);
    assert.equal(files[0].getValue(),original);
}));

test('choice ownership follows weave depth rather than indentation and stops at gathers', () => project({
    'main.ink':'-> start\n=== start ===\n* [Outer]\n* * [Inner] -> home\n* * [Other] -> home\n- Gathered.\n-> home\n=== home ===\n-> END\n'
}, files => {
    const graph=buildStoryMap(files), choices=node(graph,'start').choices;
    assert.deepEqual(choices.map(choice=>choice.label),['Outer','Inner','Other']);
    const exits=graph.connections.filter(edge=>edge.source===node(graph,'start').id);
    assert.equal(exits[0].choiceId,choices[1].id);assert.equal(exits[1].choiceId,choices[2].id);assert.equal(exits[2].choiceId,undefined);
    assert.equal(choices[0].connectable,false,'A complex implicit weave must not acquire an ambiguous exit');
}));

test('connecting an existing flat choice preserves its text, comments and shared undo history', () => project({
    'main.ink':'-> start\r\n=== start ===\r\n* [Visit]\r\n    You step out. // keep\r\n* [Stay]\r\n    You wait.\r\n- Together.\r\n-> END\r\n=== market ===\r\nMarket.\r\n-> END\r\n'
}, files => {
    const { connectChoice }=require('../renderer/storyMapModel'), graph=buildStoryMap(files), original=files[0].getValue();
    const choice=node(graph,'start').choices[0];connectChoice(files,choice,node(graph,'market').id);
    assert(files[0].getValue().includes('You step out. // keep\r\n    -> market\r\n* [Stay]'));
    const runtime=new Compiler(files[0].getValue()).Compile();while(runtime.canContinue)runtime.Continue();runtime.ChooseChoiceIndex(0);
    let text='';while(runtime.canContinue)text+=runtime.Continue();assert(text.includes('Market.'));
    assert.throws(()=>connectChoice(files,choice,node(graph,'market').id),/changed/i);
    assert(run(undo,files[0].document));assert.equal(files[0].getValue(),original);
}));

test('implicit return flow is not treated as an unconnected flat choice', () => project({
    'main.ink':'=== scene ===\n* [Return]\n    ->->\n'
}, files => {
    const {connectChoice}=require('../renderer/storyMapModel'), graph=buildStoryMap(files), choice=node(graph,'scene').choices[0], original=files[0].getValue();
    assert.equal(choice.connectable,false);
    assert.throws(()=>connectChoice(files,choice,node(graph,'scene').id),/source/i);assert.equal(files[0].getValue(),original);
}));
