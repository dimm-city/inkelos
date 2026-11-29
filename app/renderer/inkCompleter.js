const { tokenAt, keywords } = require("./inkLanguage.js");
const { identifierCharacters } = require('./inkIdentifiers.js');
const word = new RegExp(`[${identifierCharacters}.]+`);
const validWord = new RegExp(`^[${identifierCharacters}.]+$`);

exports.inkCompleter = {
    inkFiles: [],
    complete(context) {
        const match = context.matchBefore(word);
        if (!match && !context.explicit) return null;
        const type = (tokenAt(context.state, context.pos) || {}).type || "";
        const targets = /divert|flow|\.label/.test(type);
        const logic = type.includes("logic");
        const options = new Map();
        const add = (label, detail, type) => {
            if (!options.has(label)) options.set(label, { label, detail, type });
        };
        for (const file of this.inkFiles) {
            if (targets || logic) for (const name of file.symbols.getCachedDivertTargets()) add(name, "Divert Target", "function");
            if (logic) for (const name of file.symbols.getCachedVariables()) add(name, "Variable", "variable");
            if (!targets) for (const name of file.symbols.getCachedVocabWords()) add(name, "Vocabulary", "text");
        }
        for (const keyword of keywords) add(keyword, "Ink Keyword", "keyword");
        return { from: match ? match.from : context.pos, options: [...options.values()], validFor: validWord };
    }
};
