const { tokenAt } = require('./inkLanguage.js');
const { identifierCharacters } = require('./inkIdentifiers.js');
const word = new RegExp(`[${identifierCharacters}.]+`);
const validWord = new RegExp(`^[${identifierCharacters}.]*$`);
const divert = new RegExp(`(?:->|<-)\\s*[${identifierCharacters}.]*$`);
const declarations = ['VAR', 'CONST', 'LIST', 'INCLUDE', 'EXTERNAL', 'TODO'];
const builtins = {
    CHOICE_COUNT: '()', TURNS: '()', TURNS_SINCE: '(-> target)', READ_COUNT: '(-> target)',
    RANDOM: '(min, max)', SEED_RANDOM: '(seed)', MIN: '(a, b)', MAX: '(a, b)',
    POW: '(base, exponent)', INT: '(value)', FLOAT: '(value)', FLOOR: '(value)', CEILING: '(value)',
    LIST_COUNT: '(list)', LIST_MIN: '(list)', LIST_MAX: '(list)', LIST_VALUE: '(list)',
    LIST_ALL: '(list)', LIST_INVERT: '(list)', LIST_RANGE: '(list, min, max)', LIST_RANDOM: '(list)'
};

// Token context supplies comments/logic; the line prefix handles incomplete syntax
// (notably a bare arrow or brace) before a target has its own syntax token.
function contextKind(type, before, prefix) {
    if (/comment|tag|todo|customInstruction/.test(type)) return null;
    let quoted = false;
    for (let i = 0; i < before.length; i++) {
        if (before[i] === '\\') i++;
        else if (before[i] === '"') quoted = !quoted;
    }
    if (quoted && (/logic|divert\.parameter/.test(type) || /^\s*~/.test(before))) return null;
    if (/^\s*INCLUDE\s+/.test(before)) return 'include';
    if (divert.test(before)) return 'target';
    if (/^\s*(VAR|CONST)\s+[^=]+=[^=]*$/.test(before)) return 'initializer';
    if (/^\s*~\s*temp\s+[^=]+$/.test(before)) return null;
    if (/^\s*(VAR|CONST|LIST|EXTERNAL)\s+/.test(before) || /flow\..*declaration|\.label/.test(type)) return null;
    if (/(?:^|[^\\])\{[^{}:|]*$/.test(before) ||
        (/logic\.multiline/.test(type) && /^\s*-\s*[^:{}|]*$/.test(before)) ||
        /^\s*~/.test(before) || /divert\.parameter/.test(type) ||
        /logic\.(?:inline$|inline\.conditional\.condition|conditional\.multiline\.condition|multiline\.branch\.condition)/.test(type) || before.endsWith('{')) return 'expression';
    if (/^\s*$/.test(before) || (/^\s*[A-Z]+$/.test(before) && declarations.some(name => name.startsWith(prefix)))) return 'declaration';
    return 'prose';
}

exports.inkCompleter = {
    inkFiles: [],
    complete(context) {
        const match = context.matchBefore(word);
        if (!match && !context.explicit) return null;
        const line = context.state.doc.lineAt(context.pos), before = context.state.sliceDoc(line.from, context.pos);
        const prefix = match ? match.text : '';
        const type = (tokenAt(context.state, context.pos) || {}).type || '';
        const kind = contextKind(type, before, prefix);
        if (!kind) return null;
        const options = new Map();
        const add = (label, type, detail, boost = 0) => {
            if (!options.has(label) || boost > options.get(label).boost) options.set(label, { label, type, detail, boost });
        };
        const active = this.inkFiles.find(file => file.document.state.doc === context.state.doc);
        if (kind === 'include') {
            for (const file of this.inkFiles) if (file !== active && !file.isMain?.()) {
                add(file.relativePath().replace(/\\/g, '/'), 'text', 'Project file');
            }
            return { from: line.from + /^\s*INCLUDE\s+/.exec(before)[0].length,
                options: [...options.values()], validFor: /^[^\r\n]*$/ };
        }
        if (kind === 'declaration') {
            for (const name of declarations) add(name, 'keyword', 'Ink declaration');
        } else if (kind === 'prose') {
            if (!match || (!context.explicit && prefix.length < 3)) return null;
            for (const file of this.inkFiles) {
                // Fresh symbols also keep suggestions in step with unsaved changes.
                file.symbols.getCompletionSymbols();
                for (const name of file.symbols.getCachedVocabWords()) add(name, 'text', 'Story word');
            }
        } else {
            const scope = active?.symbols.symbolAtPos({ row: line.number - 1, column: context.pos - line.from });
            const scopePath = scope?.path || '';
            for (const file of this.inkFiles) for (const symbol of file.symbols.getCompletionSymbols()) {
                if (symbol.local && (file !== active || symbol.row > line.number - 1 ||
                    (scopePath !== symbol.scope && !(symbol.scope && scopePath.startsWith(symbol.scope + '.'))))) continue;
                if (kind === 'target' && ((!symbol.flow && !symbol.isTarget) || symbol.isfunc)) continue;
                if (kind === 'initializer' && !['constant', 'enum'].includes(symbol.type) && symbol.detail !== 'List') continue;
                const detail = symbol.detail + (file.relativePath ? ' · ' + file.relativePath() : '');
                add(symbol.label, symbol.type, detail, symbol.local ? 10 : 0);
                if (symbol.flow && symbol.scope && file === active &&
                    (scopePath === symbol.scope || scopePath.startsWith(symbol.scope + '.'))) {
                    add(symbol.label.slice(symbol.scope.length + 1), symbol.type, detail, 10);
                }
            }
            if (kind === 'target') {
                add('END', 'keyword', 'End the story'); add('DONE', 'keyword', 'End this flow');
            } else if (kind === 'initializer') {
                add('true', 'keyword', 'Boolean value'); add('false', 'keyword', 'Boolean value');
            } else {
                for (const [name, signature] of Object.entries(builtins)) add(name, 'function', signature);
                for (const name of ['true', 'false', 'and', 'or', 'not', 'mod', 'has', 'hasnt']) add(name, 'keyword', 'Ink expression');
                if (/^\s*~\s*[\w]*$/.test(before)) {
                    add('temp', 'keyword', 'Declare a local variable');
                    if (scope?.isfunc) add('return', 'keyword', 'Return a function value');
                }
            }
        }
        return options.size ? { from: match ? match.from : context.pos, options: [...options.values()], validFor: validWord } : null;
    }
};
