const { tokenAt, keywords } = require("./inkLanguage.js");

exports.inkCompleter = {
    inkFiles: [],
    complete(context) {
        const word = context.matchBefore(/[\w.]+/);
        if (!word && !context.explicit) return null;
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
        return { from: word ? word.from : context.pos, options: [...options.values()], validFor: /[\w.]+/ };
    }
};
