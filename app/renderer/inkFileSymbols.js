const _ = require("lodash");
const { identifier } = require('./inkIdentifiers.js');
const listName = new RegExp(identifier, 'g');

function InkFileSymbols(inkFile, events) {
    this.inkFile = inkFile;
    this.events = events;

    this.dirty = true;
    this.parseTimeout = null;

    this.divertTargets = new Set();
    this.variables = new Set();
    this.externals = new Set();
    this.vocabWords = new Set();

    this.stopObserving = this.inkFile.document.onChange(() => {
        this.dirty = true;
        this.scheduleParse();
    });
}

InkFileSymbols.prototype.dispose = function() {
    clearTimeout(this.parseTimeout);
    this.parseTimeout = null;
    this.stopObserving();
}

InkFileSymbols.prototype.scheduleParse = function() {
    if( this.parseTimeout ) 
        clearTimeout(this.parseTimeout);

    this.parseTimeout = setTimeout(() => {
        this.parseTimeout = null;
        this.parse();
    }, 200);
}

InkFileSymbols.prototype.parse = function() {

    // Navigation can request a parse before the debounce fires. Do the work once.
    clearTimeout(this.parseTimeout);
    this.parseTimeout = null;

    const source = this.inkFile.getValue(), lines = source.split(/\r\n?|\n/);
    const completionSymbols = [], tempRows = new Set();
    var includes = [];
    var lastIncludeRow = -1;

    const flowTypes = [
        { name: "Knot",   code: ".knot.declaration",   level: 1 },
        { name: "Stitch", code: ".stitch.declaration", level: 2 },
        { name: "Choice", code: "choice.label",        level: 3 },
        { name: "Gather", code: "gather.label",        level: 3 },
    ];
    const varTypes = [
        { name: "Variable", code: "var-decl"  },
        { name: "List",     code: "list-decl" },
        { name: "External", code: "external"},
    ];
    const topLevelInkFlow = { level: 0 };

    var symbolStack = [{
        flowType: topLevelInkFlow,
        innerSymbols: {},
        rangeIndex: []
    }];
    symbolStack.currentElement = function() {
        var currElement = this[this.length-1];
        return currElement;
    }

    var globalTags = [];
    var globalDictionaryStyleTags = {};

    var divertTargets = new Set();
    var variables = new Set();
    var externals = new Set();
    var vocabWords = new Set();

    var isfunc = false;
    for (const tok of this.inkFile.inkMode.tokens(source)) {
        const scope = symbolStack.currentElement();
        const addCompletion = (label, type, detail, parent = '', extra = {}) =>
            completionSymbols.push({ label, type, detail, scope: parent, row: tok.row, ...extra });
        if (tok.type.startsWith('flow.') && tok.type.endsWith('.parameters')) {
            const flow = completionSymbols.at(-1);
            if (flow) flow.detail += ' ' + tok.value;
            for (const parameter of tok.value.slice(1, -1).split(',')) {
                const name = new RegExp(`^\\s*(?:ref\\s+|->\\s*)?(${identifier})\\s*$`).exec(parameter);
                if (name) addCompletion(name[1], 'variable', 'Parameter', scope.path, { local: true, isTarget: parameter.trimStart().startsWith('->') });
            }
        }
        if (tok.type === 'logic.tilda' && !tempRows.has(tok.row)) {
            tempRows.add(tok.row);
            const temp = new RegExp(`^\\s*~\\s*temp\\s+(${identifier})(?![\\w])`).exec(lines[tok.row]);
            if (temp) addCompletion(temp[1], 'variable', 'Local variable', scope.path, { local: true, isTarget: /=\s*->/.test(lines[tok.row]) });
        }
        //Flag, if triggered, the next "name" is a function. 
        if (tok.type.endsWith("function"))
        isfunc = true
        
        // Token is some kind of name?
        if( tok.type.indexOf(".name") != -1 ) {

            var symbolName = tok.value;

            const findType = (token, typeList) =>
                typeList.find(
                    (type) => token.type.indexOf(type.code) != -1);

            const flowType = findType(tok, flowTypes);
            const varType  = findType(tok, varTypes);

            if( flowType ) {
                while( flowType.level <= symbolStack.currentElement().flowType.level )
                    symbolStack.pop();

                var symbol = {
                    name: symbolName,
                    isfunc : isfunc,
                    flowType: flowType,
                    row: tok.row,
                    column: tok.start,
                    inkFile: this.inkFile
                };

                var parent = symbolStack.currentElement();
                symbol.path = parent.path ? parent.path + '.' + symbolName : symbolName;
                addCompletion(symbol.path, isfunc ? 'function' : 'namespace',
                    isfunc ? 'Function' : flowType.name, parent.path || '', { flow: true, isfunc });
                if( parent != symbolStack )
                    symbol.parent = parent;

                if( !parent.innerSymbols ) {
                    parent.innerSymbols = {};
                    parent.rangeIndex = [];
                }
                parent.innerSymbols[symbolName] = symbol;
                parent.rangeIndex.push({
                    rowStart: symbol.row,
                    symbol: symbol
                });
                symbolStack.push(symbol);
                divertTargets.add(symbolName);
                isfunc = false
            }
            else if( varType ) {
                if (varType.name === 'External') {
                    addCompletion(symbolName, 'function', 'External ' + (lines[tok.row].match(/\([^)]*\)/)?.[0] || '()'));
                } else {
                    const declaration = new RegExp(`^\\s*(VAR|CONST|LIST)\\s+(${identifier})`).exec(lines[tok.row]);
                    if (declaration && declaration[2] === symbolName) {
                        addCompletion(symbolName, declaration[1] === 'CONST' ? 'constant' : 'variable',
                            declaration[1] === 'LIST' ? 'List' : declaration[1] === 'CONST' ? 'Constant' : 'Variable',
                            '', { isTarget: /=\s*->/.test(lines[tok.row]) });
                        if (declaration[1] === 'LIST') for (const item of lines[tok.row].split('//')[0].slice(lines[tok.row].indexOf('=') + 1).split(',')) {
                            const name = new RegExp(`^\\s*\\(?\\s*(${identifier})`).exec(item);
                            if (name) addCompletion(symbolName + '.' + name[1], 'enum', 'List item');
                        }
                    }
                }
                switch (tok.type){
                    case "external.declaration.name":
                        externals.add(symbolName)
                    default:
                        variables.add(symbolName);
                }
            }
            // Not a knot/stitch/gather/choice nor a variable. Do nothing.
        }

        // DIVERT
        else if( tok.type == "divert.target" && tok.value.trim().length > 0 ) {
            divertTargets.add(tok.value);
        }

        // LIST
        else if( tok.type == "list-decl.item" && tok.value.trim().length > 0 ) {
            // Extract the name from the line
            var potentialNames = tok.value.match(listName) || [];
            potentialNames.forEach(potentialName => {
                // Exclude "names" that are only numbers
                if( !(/^\d*$/.test(potentialName)) ) {
                    variables.add(potentialName);
                }
            });
        }

        // INCLUDE
        else if( tok.type.indexOf("include.filepath") != -1 && tok.value.trim().length > 0 ) {
            includes.push(tok.value);
            lastIncludeRow = tok.row;
        }

        // Global tags
        else if( tok.type == "tag" && symbolStack.currentElement().flowType.level == 0 ) {
            // Skip leading #
            var tagContent = tok.value.substring(1).trim();
            globalTags.push(tagContent);

            var dictStyleMatches = tagContent.match(/\s*(\w+)\s*:\s*(.+)/);
            if( dictStyleMatches ) {
                var dictKey = dictStyleMatches[1];
                var dictContent = dictStyleMatches[2];
                globalDictionaryStyleTags[dictKey] = dictContent;
            }
        }

        // Prose text
        else if( tok.type == "text" ) {
            var words = tok.value.split(/\W+/);
            words.forEach(word => {
                if( word.length >= 3 ) {
                    vocabWords.add(word);
                }
            });
        }

    } // for each token

    this.symbols = symbolStack[0].innerSymbols;
    this.rangeIndex = symbolStack[0].rangeIndex;

    this.globalTags = globalTags;
    this.globalDictionaryStyleTags = globalDictionaryStyleTags;

    this.divertTargets = divertTargets;
    this.variables = variables;
    this.externals = externals;
    this.vocabWords = vocabWords;
    this.completionSymbols = completionSymbols;
    // Detect whether the includes actually changed at all
    var oldIncludes = this.includes || [];
    this.includes = includes;
    this.lastIncludeRow = lastIncludeRow;

    var includesChanged = false;
    if( includes.length != oldIncludes.length ) {
        includesChanged = true;
    } else {
        var beforeAndAfter = _.union(includes, oldIncludes);
        includesChanged = beforeAndAfter.length != includes.length;
    }

    if( includesChanged )
        this.events.includesChanged(this.includes);

    this.dirty = false;
}

InkFileSymbols.prototype.flowAtPos =function(pos){
    if (this.dirty) this.parse();
    return symbolsWithinIndex(this.rangeIndex, pos);
}
 
InkFileSymbols.prototype.symbolAtPos = function(pos) {

    if( this.dirty ) this.parse();
    return symbolWithinIndex(this.rangeIndex, pos);
}

// Range index is an index of all the symbols by row number,
// nested into a hierarchy. 
function symbolWithinIndex(rangeIndex, pos, includeFlows=true, includeVars=true) {
    if( !rangeIndex )
        return null;

    // Loop through range until we find the symbol,
    // then dig in to see if we can find a more accurate sub-symbol
    for(var i=0; i<rangeIndex.length; i++) {
        var nextRangeElement = null;
        var isValidSymbol = false;
        if( i < rangeIndex.length-1 ) {
            nextRangeElement = rangeIndex[i+1];
            isValidSymbol = ((nextRangeElement.symbol.flowType && includeFlows) || (nextRangeElement.symbol.varType && includeVars))
        }
        if( pos.row >= rangeIndex[i].rowStart && (!nextRangeElement || pos.row < nextRangeElement.rowStart) ) {
            var symbol = rangeIndex[i].symbol;
            isValidSymbol = ((symbol.flowType && includeFlows) || (symbol.varType && includeVars))
            if (isValidSymbol){
                return symbolWithinIndex(symbol.rangeIndex, pos) || symbol;
            }
        }
    }

    // Only if it's an empty range, so impossible?
    return null;
}

//Similar to above function, but this returns an array of the possible symbols that
//a cursor could belong to. This makes it possible to select
//a chosen symbol to interact with, for example finding what knot
//a line belongs to. 
function symbolsWithinIndex(rangeIndex, pos) {
    if( !rangeIndex )
        return null;
    var symbols = {};
    var start = 0;
    var end = rangeIndex.length-1;
    //While there is a range to explore
    while (rangeIndex && start <= end) {
        //Fine next element, if there is one.
        var nextRangeElement = null;
        if( start < end ) {
            nextRangeElement = rangeIndex[start+1];
        }
        //If there is no next element, or if the next element goes too far, then
        //current element is the looked for item. 
        if( (!nextRangeElement || pos.row < nextRangeElement.rowStart )) {
            var symbol = rangeIndex[start].symbol;
            //We don't want extras, so only add a symbol if it fits!
            if (pos.row >= symbol.row){
                symbols[symbol.flowType.name] = symbol;
            }
            rangeIndex = symbol.rangeIndex;
            start = 0;
            end = (rangeIndex)? rangeIndex.length - 1 : 0; 
        }
        else{
            start += 1;
        }
    }
    return symbols;
}
InkFileSymbols.prototype.getSymbols = function() {
    if( this.dirty ) this.parse();
    return this.symbols;
}

InkFileSymbols.prototype.getIncludes = function() {
    if( this.dirty ) this.parse();
    return this.includes;
}

InkFileSymbols.prototype.getLastIncludeRow = function() {
    if( this.dirty ) this.parse();
    return this.lastIncludeRow;
}

InkFileSymbols.prototype.getCachedDivertTargets = function() {
    return this.divertTargets;
}

InkFileSymbols.prototype.getCompletionSymbols = function() {
    if (this.dirty) this.parse();
    return this.completionSymbols;
}

InkFileSymbols.prototype.getCachedVariables = function() {
    return this.variables;
}

InkFileSymbols.prototype.getCachedExternals = function() {
    return this.externals;
}

InkFileSymbols.prototype.getCachedVocabWords = function() {
    return this.vocabWords;
}

exports.InkFileSymbols = InkFileSymbols;
