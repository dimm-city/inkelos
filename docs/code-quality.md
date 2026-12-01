# Code-quality gates

Install the locked development dependencies in `app/` and run:

```sh
npm ci
npm run quality
npm test
```

`quality` runs ESLint, FTA and the baseline history check. The test workflow runs
it before installing Electron/building the UI on Linux, macOS and Windows.
Release builds run the same gate before testing and packaging. No code-quality
tool is a production dependency.

## What is checked

- ESLint 10.16.0, with the recommended JavaScript rules and a per-function
  complexity limit of 20. Electron renderer code has browser/Node globals; tests
  have Mocha globals and browser globals where they run Playwright callbacks.
- The recommended Svelte rules from `eslint-plugin-svelte` 3.24.1, including
  component/template checks. This is linting, not a TypeScript or Svelte type check.
- FTA 3.0.0, with a maximum score of 60 for files without a legacy allowance.
  [FTA describes scores above 60 as needing improvement](https://ftaproject.dev/docs/scoring).
  Scores are rounded to two decimal places to avoid floating-point noise.

The scope is maintained JavaScript, CommonJS, ES modules and Svelte components in
`app/`, `build/` and `templates/`. Tests and build helpers are included. Dependencies,
minified third-party JavaScript, generated documentation and compiled Svelte output
are excluded. FTA does not parse `.svelte`; those files are covered by ESLint.
The shared scope is declared in `app/eslint.config.mjs`.

## Existing debt and ratchets

This rollout records existing lint debt in ESLint's native
`eslint-suppressions.json` and FTA scores above 60 in `fta-baseline.json`.
It does not disable rules or reformat the application to obtain a passing build.
The new gate implementation itself meets the configured rules and score limit.

- A new lint violation fails unless an existing allowance covers that same file
  and rule. New files start without lint allowances.
- Each file above FTA 60 must stay at or below its recorded score. Other files
  may grow within the standard limit; allowances cannot move between files.
- Fixing lint debt leaves an unused suppression, which makes ESLint fail until
  it is pruned. Deleted or out-of-scope files cannot retain lint allowances. Improving/deleting an FTA-budgeted file similarly requires lowering
  or removing its allowance.
- CI compares committed baseline changes with the PR base or previous `master`
  commit. Added/increased allowances and a raised FTA limit fail even when a
  contributor regenerates the baseline files. The initial rollout is the one
  bootstrap exception because its parent has no baselines.

After improving code:

```sh
npm run quality:ratchet
npm run quality
npm test
```

Commit the smaller baseline alongside the code change. `quality:ratchet` prunes
ESLint suppressions and lowers/removes FTA allowances; it refuses to raise an FTA
allowance. Do not use `eslint --suppress-all` to hide new violations. Analyzer
upgrades, rule changes and scope changes require deliberate review rather than
silently replacing debt budgets.

For a local comparison against the integration branch, use:

```sh
npm run quality -- --base origin/master
```

CI supplies `QUALITY_BASE` explicitly. Without it or `--base`, local checks compare
baseline edits with `HEAD`. An invalid/missing explicit Git revision fails instead
of silently disabling the history check.

## Individual commands and limits

- `npm run lint`: ESLint with existing suppressions; warnings and unused
  suppressions fail.
- `npm run lint:prune`: remove resolved lint suppressions.
- `npm run fta`: analyze maintained JavaScript and validate its score budgets.

ESLint's native allowances count violations by file/rule, not by source location.
Replacing one violation with another of the same rule in the same file is not
caught by that count alone. FTA is an aggregate maintainability signal; it does not
prove correctness or catch every complexity problem. Continue reviewing changed
code and running its behavioral tests. These gates prevent measurable debt growth
and require improvements to be retained; they do not replace engineering judgment.
