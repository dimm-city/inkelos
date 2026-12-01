// Budgets belong to individual files/rules; reductions cannot fund other debt.
function lintBudgets(value, files) {
    const budgets = {};
    for (const [file, rules] of Object.entries(value)) {
        if (files && !files.has(file)) throw Error(file + ': remove stale lint allowances (quality:ratchet prunes deleted files).');
        for (const [rule, entry] of Object.entries(rules)) {
            if (!Number.isInteger(entry.count) || entry.count < 1) throw Error('Invalid lint suppression count: ' + file + ' ' + rule);
            budgets[file + ':' + rule] = entry.count;
        }
    }
    return budgets;
}
function ftaBudgets(value) {
    if (value.version !== 1 || value.ftaVersion !== '3.0.0' || !Number.isFinite(value.newFileLimit)) throw Error('Invalid FTA baseline format or analyzer version.');
    const budgets = { newFileLimit: value.newFileLimit };
    for (const [file, score] of Object.entries(value.files)) {
        if (!Number.isFinite(score) || score <= value.newFileLimit) throw Error('Invalid FTA allowance: ' + file);
        budgets[file] = score;
    }
    return budgets;
}
function increases(current, previous) {
    return Object.entries(current).filter(([key, amount]) => amount > (previous[key] ?? 0)).map(([key, amount]) => key + ': ' + (previous[key] ?? 0) + ' → ' + amount);
}
function scoreChanges(scores, baseline) {
    ftaBudgets(baseline);
    const failures = [];
    for (const [file, score] of Object.entries(scores)) {
        const cap = baseline.files[file] ?? baseline.newFileLimit;
        if (score > cap) failures.push(file + ': FTA ' + score + ' exceeds ' + cap);
    }
    for (const [file, allowance] of Object.entries(baseline.files)) {
        if ((scores[file] ?? 0) < allowance) failures.push(file + ': lower/remove the FTA allowance with npm run quality:ratchet');
    }
    return failures;
}
module.exports = { lintBudgets, ftaBudgets, increases, scoreChanges };
