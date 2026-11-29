const $ = window.jQuery = require('./jquery-2.2.3.min.js');
const ipc = require("electron").ipcRenderer;
require("./util.js");

const { EditorState, EditorSelection, Prec } = require("@codemirror/state");
const { EditorView, keymap, drawSelection } = require("@codemirror/view");
const { history, historyKeymap, defaultKeymap } = require("@codemirror/commands");
const { InkMode } = require("./inkLanguage.js");

const i18n = require("./i18n.js");

var expressionViews = [];
var events = {};

function ExpressionWatchView() {
    this.$expression = $(`
        <tr>
            <td class="expressionLabel">${i18n._("Every turn:")}</td>
            <td class="expressionInput">
                <div class="expressionEditor"></div>
                <div class="removeButton"><span class="icon icon-cancel-circled"></span></div>
            </td>
        </tr>`);
    $(".expressionWatch tbody").append(this.$expression);

    this.editor = new EditorView({
        parent: this.$expression.find(".expressionEditor").get(0),
        state: EditorState.create({
            doc: "x is {x}",
            selection: EditorSelection.create([EditorSelection.range(0, 1), EditorSelection.range(6, 7)]),
            extensions: [
                new InkMode().extension, history(), drawSelection(), EditorState.allowMultipleSelections.of(true),
                Prec.highest(keymap.of([{ key: "Enter", shift: () => true, run: () => true }])),
                keymap.of([...historyKeymap, ...defaultKeymap]),
                EditorView.clipboardInputFilter.of(text => text.replace(/[\r\n]+/g, " ")),
                EditorState.transactionFilter.of(tr => tr.docChanged && tr.newDoc.lines > 1 ? [] : tr),
                EditorView.contentAttributes.of({ "aria-label": "Watch expression" }),
                EditorView.updateListener.of(update => { if (update.docChanged) events.change(); })
            ]
        })
    });
    this.editor.focus();

    // Hook up remove button
    this.$expression.find(".removeButton").on("click", (event) => {
        this.editor.destroy();
        this.$expression.remove();
        expressionViews.remove(this);
        event.preventDefault();
        events.change();
    });
}

ExpressionWatchView.prototype.getValue = function() {
    return this.editor.state.doc.toString();
}

ExpressionWatchView.prototype.focus = function() {
    return this.editor.focus();
}

ExpressionWatchView.setEvents = (e) => {
    events = e;
}

ExpressionWatchView.numberOfExpressions = () => expressionViews.length;
ExpressionWatchView.getExpression = (i) => expressionViews[i].editor.state.doc.toString();

ExpressionWatchView.totalHeight = () => $(".expressionWatch").height();

ipc.on("add-watch-expression", () => {
    var expressionWatchView = new ExpressionWatchView();
    expressionViews.push(expressionWatchView);
    events.change();
});

exports.ExpressionWatchView = ExpressionWatchView;