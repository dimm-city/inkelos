function leadingTags(node, rows) {
    const doc = node.document, tags = [];
    if (!rows) {
        rows = new Map();
        for (const token of node.file.inkMode.tokens(doc.toString())) {
            if (!rows.has(token.row)) rows.set(token.row, []);
            rows.get(token.row).push(token);
        }
    }
    for (let row = doc.lineAt(node.bodyFrom).number; row <= doc.lines; row++) {
        const line = doc.line(row);
        if (line.from >= node.to) break;
        const current = (rows.get(row - 1) || []).filter(token => token.value.trim());
        if (!current.length || current.every(token => token.type.includes('comment'))) continue;
        if (current[0].type !== 'tag' || line.text.slice(0, current[0].start).trim()) break;
        const starts = []; let end = line.text.length;
        for (let i = current[0].start; i < line.text.length; i++) {
            if (line.text[i] === '\\') { i++; continue; }
            if (line.text.slice(i, i + 2) === '//') { end = i; break; }
            if (line.text[i] === '#') starts.push(i);
        }
        for (let i = 0; i < starts.length; i++) {
            const stop = starts[i + 1] ?? end;
            const match = line.text.slice(starts[i], stop).match(/^#\s*(\w+)\s*:\s*(.*)$/);
            const wholeLine = starts.length === 1 && end === line.text.length;
            if (match) tags.push({ key: match[1].toLowerCase(), value: match[2].trim().replace(/\\([\\#{}\[\]\/])/g, '$1'),
                from: wholeLine ? line.from : line.from + starts[i], to: wholeLine ? Math.min(line.to + 1, doc.length) : line.from + stop });
        }
    }
    return tags;
}


module.exports = { leadingTags };
