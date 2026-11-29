const { EventEmitter } = require("events");
const { EditorState, EditorSelection, Compartment } = require("@codemirror/state");
const { history } = require("@codemirror/commands");

// Each file owns its immutable editor state, including selection and undo history.
// Only the visible file is attached to the shared editor view.
class InkDocument extends EventEmitter {
    constructor(text, mode) {
        super();
        this.mode = mode;
        this.language = new Compartment();
        this.history = new Compartment();
        this.presentation = new Compartment();
        this.viewExtensions = [];
        this.view = null;
        this.scrollSnapshot = null;
        this.lineEnding = (text.match(/\r\n?|\n/) || ["\n"])[0];
        this.state = this.createState(text);
    }

    createState(doc, selection) {
        return EditorState.create({ doc, selection, extensions: [
            this.history.of(history()), EditorState.allowMultipleSelections.of(true),
            this.language.of(this.mode.extension), this.presentation.of(this.viewExtensions)
        ] });
    }

    update(transactions) {
        this.state = transactions[transactions.length - 1].state;
        if (transactions.some(tr => tr.docChanged)) this.emit("change");
    }

    dispatch(spec) {
        if (this.view) this.view.dispatch(spec);
        else this.update([spec.startState ? spec : this.state.update(spec)]);
    }

    attach(view, extensions) {
        if (this.viewExtensions !== extensions) {
            this.viewExtensions = extensions;
            this.state = this.state.update({ effects: this.presentation.reconfigure(extensions) }).state;
        }
        this.view = view;
        view.setState(this.state);
        if (this.scrollSnapshot) view.dispatch({ effects: this.scrollSnapshot });
    }

    detach() {
        if (!this.view) return;
        this.scrollSnapshot = this.view.scrollSnapshot();
        this.view = null;
    }

    getValue() {
        const text = this.state.doc.toString();
        return this.lineEnding === "\n" ? text : text.replace(/\n/g, this.lineEnding);
    }

    setValue(text, resetHistory = false) {
        const lineEnding = text.match(/\r\n?|\n/);
        if (lineEnding) this.lineEnding = lineEnding[0];
        if (!resetHistory) {
            this.dispatch({ changes: { from: 0, to: this.state.doc.length, insert: text } });
            return;
        }
        const changed = text.replace(/\r\n?|\n/g, "\n") !== this.state.doc.toString();
        const length = text.replace(/\r\n?/g, "\n").length;
        const ranges = this.state.selection.ranges.map(range => EditorSelection.range(
            Math.min(range.anchor, length), Math.min(range.head, length)));
        this.state = this.state.update({
            changes: { from: 0, to: this.state.doc.length, insert: text },
            selection: EditorSelection.create(ranges, this.state.selection.mainIndex),
            effects: this.history.reconfigure([])
        }).state;
        this.state = this.state.update({ effects: this.history.reconfigure(history()) }).state;
        if (this.view) this.view.setState(this.state);
        if (changed) this.emit("change");
    }

    setMode(mode) {
        this.mode = mode;
        this.dispatch({ effects: this.language.reconfigure(mode.extension) });
    }

    getLine(row) {
        return row >= 0 && row < this.state.doc.lines ? this.state.doc.line(row + 1).text : "";
    }
}

exports.InkDocument = InkDocument;
