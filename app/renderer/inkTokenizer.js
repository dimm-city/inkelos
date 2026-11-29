// Internal Ink lexer, shared by symbol analysis and CodeMirror highlighting.
// Rules support ordered regexes, named includes, a fallback token, and pushed
// contexts that return with "pop" or reset with "start". This is not a plugin API.
const ruleFields = new Set(['include', 'regex', 'token', 'defaultToken', 'push', 'next']);

class InkTokenizer {
    constructor(definitions) {
        const compiled = new Map();
        this.tokenTypes = new Set();
        const register = type => { if (type) this.tokenTypes.add(type); };
        const expand = (rules, includes = []) => {
            if (!Array.isArray(rules)) throw new Error('An Ink rule set must be an array');
            return rules.flatMap(rule => {
                for (const field of Object.keys(rule)) {
                    if (!ruleFields.has(field)) throw new Error(`Unsupported Ink rule field: ${field}`);
                }
                if (rule.include === undefined) return [rule];
                if (Object.keys(rule).length !== 1) throw new Error('An Ink rule include cannot also define tokens or transitions');
                if (!Object.hasOwn(definitions, rule.include)) throw new Error(`Unknown Ink rule set: ${rule.include}`);
                if (includes.includes(rule.include)) throw new Error(`Cyclic Ink rule include: ${rule.include}`);
                return expand(definitions[rule.include], [...includes, rule.include]);
            });
        };
        const compile = rules => {
            if (compiled.has(rules)) return compiled.get(rules);
            const state = { rules: [], defaultToken: 'text' };
            compiled.set(rules, state);
            for (const rule of expand(rules)) {
                if (rule.defaultToken !== undefined) {
                    if (typeof rule.defaultToken !== 'string') throw new Error('An Ink fallback token must be a string');
                    if (Object.keys(rule).length !== 1) throw new Error('An Ink fallback rule cannot also match text or change context');
                    state.defaultToken = rule.defaultToken;
                }
                if (!rule.regex) {
                    if (Object.keys(rule).length !== 1 || rule.defaultToken === undefined) throw new Error('An Ink rule needs a regex or fallback token');
                    continue;
                }
                if (!(rule.regex instanceof RegExp)) throw new Error('An Ink rule regex must be a RegExp');
                if (rule.push !== undefined && !Array.isArray(rule.push)) throw new Error('An Ink rule push must be a rule array');
                if (rule.next !== undefined && (rule.push || !['pop', 'start'].includes(rule.next))) throw new Error(`Unsupported Ink transition: ${rule.next}`);
                if (rule.token !== undefined && ![].concat(rule.token).every(type => typeof type === 'string')) throw new Error('Ink token types must be strings');
                for (const type of [].concat(rule.token || [])) register(type);
                state.rules.push({ ...rule,
                    regex: new RegExp(rule.regex.source, rule.regex.flags.replace(/[dgy]/g, '') + 'dg'),
                    push: rule.push && compile(rule.push)
                });
            }
            register(state.defaultToken);
            return state;
        };
        this.start = compile(definitions.start);
    }

    tokenizeLine(line, stack = [this.start]) {
        const tokens = [];
        const emit = (type, from, to) => {
            if (to <= from) return;
            const last = tokens[tokens.length - 1];
            if (last && last.type === type && last.end === from) {
                last.end = to; last.value += line.slice(from, to);
            } else tokens.push({ type, value: line.slice(from, to), start: from, end: to });
        };
        let pos = 0;
        while (true) {
            const state = stack[stack.length - 1], depth = stack.length;
            let rule, match;
            for (const candidate of state.rules) {
                candidate.regex.lastIndex = pos;
                const found = candidate.regex.exec(line);
                if (found && (!match || found.index < match.index)) { rule = candidate; match = found; }
                if (match && match.index === pos) break;
            }
            if (!match) { emit(state.defaultToken, pos, line.length); break; }
            emit(state.defaultToken, pos, match.index);
            const end = match.index + match[0].length;
            if (Array.isArray(rule.token)) {
                if (rule.token.length !== match.length - 1) throw new Error('Ink token captures must cover the matched text exactly');
                let cursor = match.index;
                rule.token.forEach((type, i) => {
                    const range = match.indices[i + 1];
                    if (!range) return;
                    if (range[0] !== cursor) throw new Error('Ink token captures must cover the matched text exactly');
                    emit(type, range[0], range[1]);
                    cursor = range[1];
                });
                if (cursor !== end) throw new Error('Ink token captures must cover the matched text exactly');
            } else emit(rule.token || state.defaultToken, match.index, end);
            if (rule.push) stack.push(rule.push);
            else if (rule.next === 'pop' && stack.length > 1) stack.pop();
            else if (rule.next === 'start') stack.splice(0, stack.length, this.start);
            // Every step consumes source or removes a context. No arbitrary cutoff
            // can silently discard text or leave an incomplete end-of-line stack.
            if (end === pos && stack.length >= depth) throw new Error('An Ink rule must advance the source or pop a context');
            pos = end;
        }
        return tokens;
    }

    *tokens(text) {
        const stack = [this.start];
        for (const [row, line] of text.split(/\r\n?|\n/).entries()) {
            for (const token of this.tokenizeLine(line, stack)) yield { ...token, row };
        }
    }
}

exports.InkTokenizer = InkTokenizer;
