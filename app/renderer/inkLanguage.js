const { StreamLanguage, HighlightStyle, syntaxHighlighting, foldService, ensureSyntaxTree } = require("@codemirror/language");
const { Tag } = require("@lezer/highlight");

// Preserve Inky's Ink token names: highlighting, symbols and code links share them.
function inkRules(instructionPrefix) {
    const rules = {
        start: [{
            include: "#escapes"
        }, {
            include: "#comments"
        }, {
            regex: /^(\s*)(={2,})(\s*)((?:function)?)(\s*)(\w+)(\s*)(\([\w,\s->]*\))?(\s*)((?:={1,})?)/,
            token: [
                "",
                "flow.knot.declaration.punctuation",  // ===
                "flow.knot.declaration",              // whitespace
                "flow.knot.declaration.function",     // function (optional)
                "flow.knot.declaration",              // whitespace
                "flow.knot.declaration.name",         // knot_name
                "flow.knot.declaration",              // whitespace
                "flow.knot.declaration.parameters",   // (arg1, arg2)
                "flow.knot.declaration",              // whitespace
                "flow.knot.declaration.punctuation"   // ====
            ]
        }, {
            regex: /^(\s*)(=)(\s*)(\w+)(\s*)(\([\w,\s->]*\))?/,
            token: [
                "flow.stitch.declaration",             // whitespace
                "flow.stitch.declaration.punctuation", // =
                "flow.stitch.declaration",             // whitespace
                "flow.stitch.declaration.name",        // stitch_name
                "flow.stitch.declaration",             // whitespace
                "flow.stitch.declaration.parameters"   // parameters
            ]
        }, {
            include: "#statements"
        }],
        "#TODO": [{
            regex: /^(\s*)(TODO\b)(.*)/,
            token: [
                "todo",         // whitespace
                "todo.TODO",    // TODO
                "todo"          // user text
            ]
        }],
        "#choice": [{
            regex: /^(\s*)((?:[\*\+]\s?)+)(\s*)(?:(\(\s*)(\w+)(\s*\)))?/,
            token: [
                "choice",                           // whitespace
                "choice.bullets",                   // * or +
                "choice",                           // whitespace
                "choice.label",                     // ( 
                "choice.label.name",                // label_name
                "choice.label"                      // )
            ],

            // Sub section within choice
            push: [{
                token: "choice",
                regex: /$/,
                next: "pop"
            }, {
                token: "choice.weaveBracket", 
                regex: /\s*\[\s*/,                  // [ weave start 
                push: [{ 
                    token: "choice.weaveBracket", 
                    regex: /\s*\]\s*/,              // ] weave end 
                    next: "start"
                }, {
                    include: "#inlineContent" 
                }, {
                    defaultToken: "choice.weaveInsideBrackets" 
                }]
            }, {
                include: "#choice"
            }, {
                include: "#gather"
            }, {
                include: "#mixedContent"
            }, {
                include: "#comments"
            }, {
                defaultToken: "choice"
            }]
        }],
        "#escapes": [{
            token: "escape",
            regex: /\\[\[\]()\\~{}\/#*+-]/  // backslash escape sequences (e.g. \\ or \[ or \] or \~ or \#)
        }],
        "#comments": [{
            token: "punctuation.definition.comment.json",
            regex: /\/\*\*/,            // /** comment block
            push: [{
                token: "punctuation.definition.comment.json",
                regex: /\*\//,          // end comment block */
                next: "pop"
            }, {
                defaultToken: "comment.block.documentation.json"
            }]
        }, {
            token: "punctuation.definition.comment.json",
            regex: /\/\*/,              // /* comment block 
            push: [{
                token: "punctuation.definition.comment.json",
                regex: /\*\//,          // end comment block */
                next: "pop"
            }, {
                defaultToken: "comment.block.json"
            }]
        }, {
            token: [
                "punctuation.definition.comment.json",
                "comment.line.double-slash.js"
            ],
            regex: /(\/\/)(.*$)/        // // comment
        }],

        // Try different types of divert in sequence, since it's a bit complicated
        // to try to do it in one expression!
        // It's partly complicated because we need to parse it fairly accurately in
        // order to find the divert targets for hyperlinking.
        "#divert": [{
            // -> DONE|END
            regex: /(->|<-)(\s*)(DONE|END)(\s*)/,
            token: [
                "divert.operator",      // ->
                "divert",               // whitespace
                "divert.to-special",    // DONE / END
                "divert"               // whitespace
            ]
        }, {
            // Tunnel onwards
            regex: /(->->)(\s*)(\w[\w\.\s]*)/,
            token: [
                "divert.to-tunnel",      // ->->
                "divert",                // whitespace
                "divert.target"          // target.name
            ]
        }, {
            // Divert with parameters: -> knot (param, -> param2)
            regex: /(->|<-)(\s*)(\w[\w\.\s]*?)(\s*)(\()/,
            token: [
                "divert.operator",  // ->
                "divert",           // whitespace
                "divert.target",    // target.name
                "divert",           // whitespace
                "divert.operator",  // (
            ],
            push: [{
                // Divert target, as parameter to the current divert
                regex: /(->)(\s*)(\w[\w\.\s]*?)(\s*)(?![\w\.])/,
                token: [
                    "divert.parameter.operator",  // ->
                    "divert.parameter",           // whitespace
                    "divert.target",              // target.name
                    "divert.parameter"            // whitespace
                ]
            }, {
                // Explicitly parse function calls so that the close bracket
                // doesn't accidentally get parsed as the end of the parameters
                include: "#functionCallInDivertParameter"
            }, {
                regex: /\)/,
                token: "divert.parameter.operator",
                next: "pop"
            }, {
                defaultToken: "divert.parameter"
            }]
        }, {
            // Vanilla divert
            regex: /(->|<-)(\s*)(\w[\w\.\s]*?)(\s*)(?![\w\.])/,
            token: [
                "divert.operator",  // -> | <-
                "divert",           // whitespace
                "divert.target",    // target.name
                "divert"            // whitespace
            ]
        }, {
            // Divert to gather/choice point, or end of tunnel divert
            regex: /->/,
            token: "divert.operator"
        }],

        // Used to parse function calls within divert parameters so that
        // the closing bracket doesn't accidentally cause the rule to end early. 
        // Having it as a separate rule also allows it to be recursive.
        "#functionCallInDivertParameter": [{
            regex: /\w+\s*\(/,
            token: "divert.parameter",
            push: [{
                "include": "#functionCallInDivertParameter"
            }, {
                regex: /\)/,
                token: "divert.parameter",
                next: "pop"
            }, {
                defaultToken: "divert.parameter"
            }]
        }],

        "#gather": [{
            regex: /^(\s*)((?:-(?!>)\s*)+)/,
            token: [
                "gather",         // whitespace
                "gather.bullets", // - - 
            ],
            push: [{
                regex: /$/,
                token: "gather",
                next: "pop"
            }, {
                include: "#escapes"
            }, {
                include: "#gather"
            }, {
                include: "#comments"
            }, {
                include: "#logicLineInsert"
            }, {
                regex: /(\(\s*)(\w+)(\s*\)\s*)/,
                token: [
                    "gather.label",      // (
                    "gather.label.name", // label_name
                    "gather.label"       // )
                ],
            }, {
                include: "#choice"
            }, {
                include: "#mixedContent"
            }, {
                defaultToken: "gather.innerContent"
            }]
        }],

        "#globalVAR": [{
            regex: /^(\s*)(VAR|CONST)\b/, // (\s*)(\w+)(\s*)
            token: [
                "var-decl", // whitespace
                "var-decl.keyword"
            ],
            
            push: [{
                regex: /(\s*)(\w+)(\s*)/,
                token: [
                    "var-decl",      // whitespace
                    "var-decl.name", // var_name
                    "var-decl"       // whitespace
                ]
            }, 

            // The rest of the assignment line
            { 
                regex: /$/,
                token: "var-decl",
                next: "pop"
            }, {
                include: "#comments"
            }, {
                defaultToken: "var-decl"
            }]
        }],

        "#listDef": [{
            regex: /^(\s*)(LIST)\b/,
            token: [
                "list-decl", // whitespace
                "list-decl.keyword"
            ],
            
            push: [{
                regex: /(\s*)(\w+)(\s*)/,
                token: [
                    "list-decl",      // whitespace
                    "list-decl.name", // var_name
                    "list-decl"       // whitespace
                ]
            }, 

            // The rest of the assignment line
            { 
                regex: /$/,
                token: "list-decl",
                next: "pop"
            }, {
                include: "#comments"
            }, {
                defaultToken: "list-decl"
            }]
        }],

        "#INCLUDE": [{
            regex: /(\s*)(INCLUDE\b)/,
            token: [
                "include",
                "include.keyword"
            ],

            push: [{
                regex: /(\s*)([^\r\n]+)/,
                token: [
                    "include", // whitespace
                    "include.filepath"
                ]
            }, 

            // The rest of the assignment line
            { 
                regex: /$/,
                token: "include",
                next: "pop"
            }, {
                defaultToken: "include"
            }]
        }],

        "#EXTERNAL": [{
            regex: /(\s*)(EXTERNAL\b)/,
            token: [
                "external",
                "external.keyword"
            ],

            // The rest of the external line until a newline
            push: [{
                regex: /(\s*)(\w+)(\([\w,\s->]*\))?/,
                token: [
                    "external", // whitespace
                    "external.declaration.name", //function name
                    "external.declaration.parameters" //function parameters

                ]
            }, 
            { 
                regex: /$/,
                token: "external",
                next: "pop"
            }, {
                defaultToken: "external"
            }]
        }],

        "#inlineConditional": [{
            regex: /(\{)([^:\|\}]+:)/,
            token: [
                "logic.punctuation",
                "logic.inline.conditional.condition"
            ],
            push: [{
                token: "logic.inline.conditional.punctuation",
                regex: /\}/,
                next: "pop"
            }, {
                token: "logic.inline.conditional.punctuation",
                regex: /\|/
            }, {
                include: "#mixedContent"
            }, {
                defaultToken: "logic.inline.innerContent"
            }]
        }],
        "#inlineSequence": [{
            regex: /(\{)(\s*)((?:~|&|!|\$)?)(?=[^\|\}]*\|)/, // Try look ahead to make sure there's a pipe char
            token: [
                "logic.punctuation", // {
                "logic.sequence", // whitespace
                "logic.sequence.operator" // sequence type char (~&!$)
            ],
            push: [{
                token: "logic.punctuation", // }
                regex: /\}/,
                next: "pop"
            }, {
                token: "logic.sequence.punctuation", // | (but not ||)
                regex: /\|(?!\|)/
            }, {
                include: "#mixedContent"
            }, {
                defaultToken: "logic.sequence.innerContent"
            }]
        }],
        "#inlineLogic": [{
            token: "logic.punctuation",
            regex: /\{/,
            push: [{
                token: "logic.punctuation",
                regex: /\}/,
                next: "pop"
            }, {
                defaultToken: "logic.inline"
            }]
        }],
        "#multiLineLogic": [{
            regex: /^(\s*)(\{)(?:([^}:]+)(:))?(?=[^}]*$)/,
            token: [
                "logic",                                             // whitespace
                "logic.punctuation",                                 // {
                "logic.conditional.multiline.condition",             // optional initial condition
                "logic.conditional.multiline.condition.punctuation"  // :
            ],
            push: [{
                token: "logic.punctuation",                          // }
                regex: /\}/, 
                next: "pop"
            }, {
                regex: /^\s*else\s*\:/,             
                token: "conditional.multiline.else"                  // else :
            }, {
                regex: /^(\s*)(-)(?!>)((?:\s?[^:\{}]+):)?/,
                token: [
                    "logic.multiline.branch",                       // whitespace
                    "logic.multiline.branch.operator",              // - 
                    "logic.multiline.branch.condition"              // 
                ]
            }, {
                include: "#statements"
            }, {
                defaultToken: "logic.multiline.innerContent"
            }]
        }],
        "#logicLine": [{
            token: "logic.tilda",
            regex: /^\s*~\s*/,
            push: [{
                token: "logic.tilda",
                regex: /$/,
                next: "pop"
            }, {
                include: "#escapes"
            }, {
                include: "#comments"
            }, {
                defaultToken: "logic.tilda"
            }]
        }],
        "#logicLineInsert": [{
            token: "logic.tilda",
            regex: /\s*~\s*/,
            push: [{
                token: "logic.tilda",
                regex: /$/,
                next: "pop"
            }, {
                include: "#escapes"
            }, {
                include: "#comments"
            }, {
                defaultToken: "logic.tilda"
            }]
        }],
        "#tags": [{
            // e.g. #tag should be highlighted
            token: "tag",

            // End of tag condition: Note that it's very hard to get
            // this exactly right because because you can do both:
            //
            //   1. # {blue|red|green} {one|two}      
            //   2. {red #red|blue #blue|green #green} 
            //
            // So we can't have "{" or "}" signify the end of a tag
            // since that would break the most common case (1), but
            // the compromise is that it breaks the less usual case (2).
            // (Maybe there's a way to handle this with the tokenizer's push/pop
            //  state/stack based system? I never fully understood how
            //  it works!)
            //
            // Right now we simply assume that tags are always at the
            // of a line unless they're in a choice, in which case we
            // stop parsing the tag at "[" or "]".
            regex: /#[^\[\]$]+/
        }],
        "#inlineContent": [{ 
            include: "#inlineConditional"
        }, {
            include: "#inlineSequence"
        }, {
            include: "#inlineLogic"
        }], 
        "#mixedContent": [{ 
            include: "#inlineContent" 
        }, {
            include: "#divert"
        }, {
            include: "#tags"
        }, {
            token: "glue",
            regex: /<>/
        }],
        "#statements": [{
            include: "#comments"
        }, {
            include: "#escapes"
        }, {
            include: "#TODO"
        }, {
            include: "#globalVAR"
        }, {
            include: "#listDef"
        }, {
            include: "#EXTERNAL"
        }, {
            include: "#INCLUDE"
        }, {
            include: "#choice"
        }, {
            include: "#gather"
        }, {
            include: "#multiLineLogic"
        }, {
            include: "#endOfSection"
        }, {
            include: "#logicLine"
        }, {
            include: "#mixedContent"
        }, {
            include: "#customInstruction"
        }],

        // This will be added when overriden in project settings
        // "#customInstruction": [{
        // }],
    }
    

    if (instructionPrefix) rules["#customInstruction"] = [{
        regex: new RegExp("(\\s*)(" + instructionPrefix + ")(.*)"),
        token: ["customInstruction", "customInstruction.punctuation", "customInstruction"]
    }];
    return rules;
}

const tokenTags = {}, tokenTypes = {};
function tokenName(type) {
    const name = type.replace(/\./g, "_");
    if (!tokenTags[name]) {
        tokenTags[name] = Tag.define();
        tokenTypes[name] = type;
    }
    return name;
}

// The existing grammar only needs ordered regexes, includes and a context stack.
// Matching the next rule (rather than scanning character by character) keeps prose cheap.
class InkMode {
    constructor(instructionPrefix = "") {
        const definitions = inkRules(instructionPrefix), compiled = new Map();
        function expand(rules) {
            return rules.flatMap(rule => rule.include ? expand(definitions[rule.include] || []) : [rule]);
        }
        function compile(rules) {
            if (compiled.has(rules)) return compiled.get(rules);
            const state = { rules: [], defaultToken: "text" };
            compiled.set(rules, state);
            state.rules = expand(rules).filter(rule => {
                if (rule.defaultToken) state.defaultToken = rule.defaultToken;
                return rule.regex;
            }).map(rule => {
                for (const type of [].concat(rule.token || [])) if (type) tokenName(type);
                return { ...rule, regex: new RegExp(rule.regex.source, "dg"), push: rule.push && compile(rule.push) };
            });
            tokenName(state.defaultToken);
            return state;
        }
        this.start = compile(definitions.start);
        const mode = this;
        this.language = StreamLanguage.define({
            name: "ink",
            startState: () => ({ stack: [mode.start], tokens: [], index: 0 }),
            copyState: state => ({ stack: state.stack.slice(), tokens: state.tokens, index: state.index }),
            token(stream, state) {
                if (stream.sol()) {
                    state.tokens = mode.tokenizeLine(stream.string, state.stack);
                    state.index = 0;
                }
                const token = state.tokens[state.index++];
                if (!token) { stream.skipToEnd(); return null; }
                stream.pos = token.end;
                return token.type ? tokenName(token.type) : null;
            },
            blankLine: state => { mode.tokenizeLine("", state.stack); },
            tokenTable: tokenTags,
            languageData: { commentTokens: { line: "//", block: { open: "/*", close: "*/" } } }
        });
        const highlighting = HighlightStyle.define(Object.entries(tokenTags).map(([name, tag]) => ({
            tag, class: tokenTypes[name].split(".").map(part => "ink_" + part).join(" ")
        })));
        this.extension = [this.language, syntaxHighlighting(highlighting), foldService.of(inkFold)];
    }

    tokenizeLine(line, stack = [this.start]) {
        const tokens = [];
        function emit(type, from, to) {
            if (to <= from) return;
            const last = tokens[tokens.length - 1];
            if (last && last.type === type && last.end === from) {
                last.end = to; last.value += line.slice(from, to);
            } else tokens.push({ type, value: line.slice(from, to), start: from, end: to });
        }
        let pos = 0;
        // Empty end-of-line transitions must be allowed to unwind nested contexts.
        for (let transitions = 0; transitions < line.length * 4 + 100; transitions++) {
            const state = stack[stack.length - 1];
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
                rule.token.forEach((type, i) => {
                    const range = match.indices[i + 1];
                    if (range) emit(type, range[0], range[1]);
                });
            } else emit(rule.token || state.defaultToken, match.index, end);
            if (rule.push) stack.push(rule.push);
            else if (rule.next === "pop" && stack.length > 1) stack.pop();
            else if (rule.next === "start") stack.splice(0, stack.length, this.start);
            if (end === pos && stack[stack.length - 1] === state) break;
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

function tokenAt(state, pos) {
    const line = state.doc.lineAt(pos);
    const tree = ensureSyntaxTree(state, pos, 100);
    const node = tree && tree.resolveInner(pos, -1);
    const type = node && tokenTypes[node.name];
    return type ? { type, value: state.sliceDoc(node.from, node.to), start: node.from - line.from, end: node.to - line.from } : null;
}

function inkFold(state, from) {
    const line = state.doc.lineAt(from), heading = /^\s*(=+)\s*(?:function\s+)?\w+/;
    const match = heading.exec(line.text);
    if (!match) return null;
    let end = line;
    for (let i = line.number + 1; i <= state.doc.lines; i++) {
        const next = state.doc.line(i), boundary = heading.exec(next.text);
        if (boundary && (match[1].length === 1 || boundary[1].length > 1)) break;
        if (next.length) end = next;
    }
    return end.number > line.number ? { from: line.to, to: end.to } : null;
}

const keywords = ["CONST", "CHOICE_COUNT", "DONE", "END", "INCLUDE", "LIST", "LIST_ALL", "LIST_COUNT", "LIST_INVERT", "LIST_MAX", "LIST_MIN", "LIST_RANGE", "LIST_VALUE", "LIST_RANDOM", "TODO", "TURNS_SINCE", "VAR"];
module.exports = { InkMode, tokenAt, inkFold, keywords };
