const { EditorState, StateField, Compartment } = require("@codemirror/state");
const { EditorView: CodeMirror, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter,
    drawSelection, dropCursor, rectangularSelection, highlightSpecialChars, Decoration } = require("@codemirror/view");
const { defaultKeymap, historyKeymap, indentWithTab, addCursorAbove, addCursorBelow } = require("@codemirror/commands");
const { bracketMatching, codeFolding, foldGutter, foldKeymap, toggleFold, foldEffect, unfoldEffect, foldedRanges } = require("@codemirror/language");
const { search, searchKeymap, highlightSelectionMatches, openSearchPanel } = require("@codemirror/search");
const { autocompletion, completionKeymap, closeCompletion } = require("@codemirror/autocomplete");
const { lintGutter, setDiagnostics, setDiagnosticsEffect } = require("@codemirror/lint");
const { tokenAt } = require("./inkLanguage.js");
const { inkCompleter } = require("./inkCompleter.js");

let activeDocument = null, stopObservingDocument = () => {}, savedCursorPos = null, savedScrollSnapshot = null;
let annotations = [], autoCompleteDisabled = false;
let events = { change() {}, jumpToInclude() {}, jumpToSymbol() {}, changedLine() {}, navigate() {} };
const completion = new Compartment();
const completionExtension = () => autocompletion({
    activateOnTyping: !autoCompleteDisabled,
    override: [context => inkCompleter.complete(context)]
});

const diagnosticLines = StateField.define({
    create: () => Decoration.none,
    update(value, tr) {
        value = value.map(tr.changes);
        for (const effect of tr.effects) if (effect.is(setDiagnosticsEffect)) {
            const lines = new Map();
            const priority = { info: 0, warning: 1, error: 2 };
            for (const diagnostic of effect.value) {
                const from = tr.state.doc.lineAt(diagnostic.from).from;
                if (!lines.has(from) || priority[diagnostic.severity] > priority[lines.get(from)]) lines.set(from, diagnostic.severity);
            }
            value = Decoration.set([...lines].sort((a, b) => a[0] - b[0]).map(([from, severity]) =>
                Decoration.line({ class: "ink-" + (severity === "info" ? "todo" : severity) }).range(from)));
        }
        return value;
    },
    provide: field => CodeMirror.decorations.from(field)
});

function cursorPosition() {
    const pos = editor.state.selection.main.head, line = editor.state.doc.lineAt(pos);
    return { row: line.number - 1, column: pos - line.from };
}

function documentChanged() {
    events.change();
    events.changedLine(cursorPosition());
}

function codeLink(event, view) {
    const pos = view.posAtCoords({ x: event.clientX, y: event.clientY }, false);
    if (pos == null) return null;
    const token = tokenAt(view.state, Math.min(pos + 1, view.state.doc.length));
    return token && (token.type === "include.filepath" || token.type === "divert.target") ? { token, pos } : null;
}

function foldSelection(view) {
    const selection = view.state.selection.main;
    if (selection.empty) return toggleFold(view);
    let folded = null;
    foldedRanges(view.state).between(selection.from, selection.to, (from, to) => { folded = { from, to }; });
    view.dispatch({ effects: folded ? unfoldEffect.of(folded) : foldEffect.of({ from: selection.from, to: selection.to }) });
    return true;
}

const extensions = [
    lineNumbers(), highlightActiveLineGutter(), highlightActiveLine(), highlightSpecialChars(),
    drawSelection(), dropCursor(), rectangularSelection(), CodeMirror.lineWrapping,
    bracketMatching(), codeFolding(), foldGutter(), lintGutter(), diagnosticLines,
    highlightSelectionMatches(), search({ top: true }), completion.of(completionExtension()),
    keymap.of([
        { key: "Mod-h", run: openSearchPanel },
        { key: "Ctrl-Alt-ArrowUp", run: addCursorAbove },
        { key: "Ctrl-Alt-ArrowDown", run: addCursorBelow },
        { key: "Alt-l", run: foldSelection },
        ...completionKeymap, ...historyKeymap, ...searchKeymap, ...foldKeymap,
        ...defaultKeymap.filter(binding => binding.key !== "Ctrl-p" && binding.mac !== "Ctrl-p"), indentWithTab
    ]),
    CodeMirror.domEventHandlers({
        mousedown(event, view) {
            if (!event.altKey) return false;
            const link = codeLink(event, view);
            if (!link) return false;
            const line = view.state.doc.lineAt(link.pos);
            if (link.token.type === "include.filepath") events.jumpToInclude(link.token.value);
            else events.jumpToSymbol(link.token.value, { row: line.number - 1, column: link.pos - line.from });
            return true;
        },
        click(event) { if (!event.altKey) setImmediate(() => events.navigate()); },
        mousemove(event, view) {
            view.contentDOM.style.cursor = event.altKey && codeLink(event, view) ? "pointer" : "";
        },
        keyup(event, view) { if (!event.altKey) view.contentDOM.style.cursor = ""; }
    }),
    CodeMirror.contentAttributes.of({ "aria-label": "Ink source" })
];

const editor = new CodeMirror({
    parent: document.getElementById("editor"),
    state: EditorState.create({ extensions }),
    dispatchTransactions(transactions, view) {
        view.update(transactions);
        if (activeDocument) activeDocument.update(transactions);
        if (transactions.some(tr => tr.selection) && !transactions.some(tr => tr.docChanged)) events.changedLine(cursorPosition());
    }
});

function setErrors(errors) {
    annotations = errors.slice();
    const diagnostics = errors.filter(error => error.lineNumber > 0 && error.lineNumber <= editor.state.doc.lines).map(error => {
        const line = editor.state.doc.line(error.lineNumber);
        return { from: line.from, to: line.to, message: error.message,
            severity: error.type === "WARNING" ? "warning" : error.type === "TODO" ? "info" : "error" };
    });
    editor.dispatch(setDiagnostics(editor.state, diagnostics));
}

function gotoPosition(pos) {
    editor.dispatch({ selection: { anchor: pos }, effects: CodeMirror.scrollIntoView(pos, { y: "center" }) });
    editor.focus();
}

exports.EditorView = {
    clearErrors: () => setErrors([]),
    setEvents: e => { events = e; },
    getValue: () => activeDocument ? activeDocument.getValue() : editor.state.doc.toString(),
    setValue: value => activeDocument.setValue(value),
    insert: text => editor.dispatch(editor.state.replaceSelection(text)),
    gotoLine(row, column = 0) {
        const line = editor.state.doc.line(Math.max(1, Math.min(row, editor.state.doc.lines)));
        gotoPosition(line.from + Math.min(column, line.length));
    },
    addError: error => setErrors([...annotations, error]), setErrors,
    setFiles: files => { inkCompleter.inkFiles = files; },
    showInkFile(file) {
        stopObservingDocument();
        if (activeDocument) activeDocument.detach();
        activeDocument = file.document;
        activeDocument.attach(editor, extensions);
        stopObservingDocument = activeDocument.onChange(documentChanged);
        // An inactive file may still have the old completion preference in its state.
        editor.dispatch({ effects: completion.reconfigure(completionExtension()) });
        setErrors([]);
        editor.focus();
        events.changedLine(cursorPosition());
    },
    focus: () => editor.focus(),
    resize: () => editor.requestMeasure(),
    saveCursorPos() { savedCursorPos = cursorPosition(); savedScrollSnapshot = editor.scrollSnapshot(); },
    restoreCursorPos() {
        if (!savedCursorPos) return;
        const line = editor.state.doc.line(Math.min(savedCursorPos.row + 1, editor.state.doc.lines));
        editor.dispatch({ selection: { anchor: line.from + Math.min(savedCursorPos.column, line.length) }, effects: savedScrollSnapshot });
    },
    getCurrentCursorPos: cursorPosition,
    setAutoCompleteDisabled(disabled) {
        autoCompleteDisabled = disabled;
        closeCompletion(editor);
        editor.dispatch({ effects: completion.reconfigure(completionExtension()) });
    }
};
