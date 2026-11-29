const { StreamLanguage, HighlightStyle, syntaxHighlighting, foldService, ensureSyntaxTree } = require("@codemirror/language");
const { Tag } = require("@lezer/highlight");
const { InkTokenizer } = require("./inkTokenizer.js");
const { identifier, identifierCharacters } = require('./inkIdentifiers.js');

// Preserve Inky's Ink token names: highlighting, symbols and code links share them.
function inkRules(instructionPrefix) {
    const rules = {
        start: [{
            include: "#escapes"
        }, {
            include: "#comments"
        }, {
            regex: new RegExp(String.raw`^(\s*)(={2,})(\s*)((?:function)?)(\s*)(${identifier})(\s*)(\([${identifierCharacters},\s\->]*\))?(\s*)((?:={1,})?)`),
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
            regex: new RegExp(String.raw`^(\s*)(=)(\s*)(${identifier})(\s*)(\([${identifierCharacters},\s\->]*\))?`),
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
            regex: new RegExp(String.raw`^(\s*)(TODO(?![${identifierCharacters}]))(.*)`),
            token: [
                "todo",         // whitespace
                "todo.TODO",    // TODO
                "todo"          // user text
            ]
        }],
        "#choice": [{
            regex: new RegExp(String.raw`^(\s*)((?:[\*\+]\s?)+)(\s*)(?:(\(\s*)(${identifier})(\s*\)))?`),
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
            regex: new RegExp(String.raw`(->|<-)(\s*)(DONE|END)(?![${identifierCharacters}])(\s*)`),
            token: [
                "divert.operator",      // ->
                "divert",               // whitespace
                "divert.to-special",    // DONE / END
                "divert"               // whitespace
            ]
        }, {
            // Tunnel onwards
            regex: new RegExp(String.raw`(->->)(\s*)(${identifier}[${identifierCharacters}.\s]*)`),
            token: [
                "divert.to-tunnel",      // ->->
                "divert",                // whitespace
                "divert.target"          // target.name
            ]
        }, {
            // Divert with parameters: -> knot (param, -> param2)
            regex: new RegExp(String.raw`(->|<-)(\s*)(${identifier}[${identifierCharacters}.\s]*?)(\s*)(\()`),
            token: [
                "divert.operator",  // ->
                "divert",           // whitespace
                "divert.target",    // target.name
                "divert",           // whitespace
                "divert.operator",  // (
            ],
            push: [{
                // Divert target, as parameter to the current divert
                regex: new RegExp(String.raw`(->)(\s*)(${identifier}[${identifierCharacters}.\s]*?)(\s*)(?![${identifierCharacters}.])`),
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
            regex: new RegExp(String.raw`(->|<-)(\s*)(${identifier}[${identifierCharacters}.\s]*?)(\s*)(?![${identifierCharacters}.])`),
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
            regex: new RegExp(String.raw`${identifier}\s*\(`),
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
                regex: new RegExp(String.raw`(\(\s*)(${identifier})(\s*\)\s*)`),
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
            regex: new RegExp(String.raw`^(\s*)(VAR|CONST)(?![${identifierCharacters}])`),
            token: [
                "var-decl", // whitespace
                "var-decl.keyword"
            ],
            
            push: [{
                regex: new RegExp(String.raw`(\s*)(${identifier})(\s*)`),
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
            regex: new RegExp(String.raw`^(\s*)(LIST)(?![${identifierCharacters}])`),
            token: [
                "list-decl", // whitespace
                "list-decl.keyword"
            ],
            
            push: [{
                regex: new RegExp(String.raw`(\s*)(${identifier})(\s*)`),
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
            regex: new RegExp(String.raw`(\s*)(EXTERNAL(?![${identifierCharacters}]))`),
            token: [
                "external",
                "external.keyword"
            ],

            // The rest of the external line until a newline
            push: [{
                regex: new RegExp(String.raw`(\s*)(${identifier})(\([${identifierCharacters},\s\->]*\))?`),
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
            include: "#logicLine"
        }, {
            include: "#mixedContent"
        }, {
            include: "#customInstruction"
        }],

        "#customInstruction": [],
    }
    

    if (instructionPrefix) rules["#customInstruction"] = [{
        regex: new RegExp("^(\\s*)(" + String(instructionPrefix).replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + ")(.*)"),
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

// CodeMirror consumes the same pure lexer as source-symbol analysis.
class InkMode {
    constructor(instructionPrefix = "") {
        this.tokenizer = new InkTokenizer(inkRules(instructionPrefix));
        this.start = this.tokenizer.start;
        for (const type of this.tokenizer.tokenTypes) tokenName(type);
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
        return this.tokenizer.tokenizeLine(line, stack);
    }

    tokens(text) {
        return this.tokenizer.tokens(text);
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
    const line = state.doc.lineAt(from), heading = new RegExp(String.raw`^\s*(=+)\s*(?:function\s+)?${identifier}`);
    const match = heading.exec(line.text);
    if (!match) return null;
    const declaration = tokenAt(state, line.from + line.text.indexOf("=") + 1);
    if (!declaration || !declaration.type.startsWith("flow.")) return null;
    let end = line;
    for (let i = line.number + 1; i <= state.doc.lines; i++) {
        const next = state.doc.line(i), boundary = heading.exec(next.text);
        if (boundary) {
            const token = tokenAt(state, next.from + next.text.indexOf("=") + 1);
            // An unfinished parse cannot establish a safe boundary yet.
            if (!token) return null;
            if (token.type.startsWith("flow.") && (match[1].length === 1 || boundary[1].length > 1)) break;
        }
        if (next.length) end = next;
    }
    return end.number > line.number ? { from: line.to, to: end.to } : null;
}

const keywords = ["CONST", "CHOICE_COUNT", "DONE", "END", "INCLUDE", "LIST", "LIST_ALL", "LIST_COUNT", "LIST_INVERT", "LIST_MAX", "LIST_MIN", "LIST_RANGE", "LIST_VALUE", "LIST_RANDOM", "TODO", "TURNS_SINCE", "VAR"];
module.exports = { InkMode, tokenAt, inkFold, keywords };
