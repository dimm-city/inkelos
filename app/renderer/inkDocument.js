const { EditorState, EditorSelection, Compartment } = require("@codemirror/state");
const { history } = require("@codemirror/commands");

// Each file owns its immutable editor state, including selection and undo history.
// Only the visible file is attached to the shared editor view.
class InkDocument {
    #changeListeners = new Set();
    #state;

    constructor(text, mode) {
        this.mode = mode;
        this.language = new Compartment();
        this.history = new Compartment();
        this.presentation = new Compartment();
        this.viewExtensions = [];
        this.view = null;
        this.scrollSnapshot = null;
        this.lineEnding = (text.match(/\r\n?|\n/) || ["\n"])[0];
        this.#state = this.createState(text);
    }

    get state() { return this.#state; }

    createState(doc, selection) {
        return EditorState.create({ doc, selection, extensions: [
            this.history.of(history()), EditorState.allowMultipleSelections.of(true),
            this.language.of(this.mode.extension), this.presentation.of(this.viewExtensions)
        ] });
    }

    update(transactions) {
        let state = this.state;
        for (const transaction of transactions) {
            if (transaction.startState !== state) throw new RangeError("Transaction does not start from the current document state");
            state = transaction.state;
        }
        this.#state = state;
        if (transactions.some(tr => tr.docChanged)) this.#notifyChange();
    }

    onChange(listener) {
        this.#changeListeners.add(listener);
        return () => this.#changeListeners.delete(listener);
    }

    #notifyChange() {
        for (const listener of [...this.#changeListeners]) listener();
    }

    dispatch(spec) {
        if (this.view) this.view.dispatch(spec);
        else this.update([spec.startState ? spec : this.state.update(spec)]);
    }

    attach(view, extensions) {
        if (this.viewExtensions !== extensions) {
            this.viewExtensions = extensions;
            this.#state = this.state.update({ effects: this.presentation.reconfigure(extensions) }).state;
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

    dispose() {
        this.detach();
        this.#changeListeners.clear();
    }

    getValue() {
        const text = this.state.doc.toString();
        return this.lineEnding === "\n" ? text : text.replace(/\n/g, this.lineEnding);
    }

    setValue(text, resetHistory = false) {
        const lineEnding = text.match(/\r\n?|\n/);
        if (lineEnding) this.lineEnding = lineEnding[0];
        // Editor positions use CodeMirror's LF document; line endings belong to the file.
        const content = text.replace(/\r\n?/g, "\n");
        if (!resetHistory) {
            this.dispatch({ changes: { from: 0, to: this.state.doc.length, insert: content } });
            return;
        }
        const changed = content !== this.state.doc.toString();
        const ranges = this.state.selection.ranges.map(range => EditorSelection.range(
            Math.min(range.anchor, content.length), Math.min(range.head, content.length)));
        this.#state = this.state.update({
            changes: { from: 0, to: this.state.doc.length, insert: content },
            selection: EditorSelection.create(ranges, this.state.selection.mainIndex),
            effects: this.history.reconfigure([])
        }).state;
        this.#state = this.state.update({ effects: this.history.reconfigure(history()) }).state;
        if (this.view) this.view.setState(this.state);
        if (changed) this.#notifyChange();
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
