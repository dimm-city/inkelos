// Current Ink's explicit BMP character ranges (InkParser.CharacterRanges):
// https://github.com/inkle/ink/blob/master/compiler/InkParser/InkParser_CharacterRanges.cs
// Older bundled Linux/Windows and inkjs 2.4 compilers lack the kana ranges;
// the editor recognizes the shared language while compiler diagnostics retain
// authority over each toolchain's accepted source. These differ from JavaScript's
// Unicode identifier classes: some symbols/marks are allowed, and some scripts
// and decomposed Latin combining accents are not. Compiler-backed tests guard
// the ranges and exclusions when either compiler is updated.
const identifierCharacters = 'A-Za-z0-9_\\u0080-\\u024f\\u0370-\\u0373\\u0376-\\u0377\\u0386\\u0388-\\u038a\\u038c\\u038e-\\u03a1\\u03a3-\\u0481\\u048a-\\u04ff\\u0531-\\u0556\\u0561-\\u0587\\u058f-\\u06ff\\u3041-\\u3096\\u30a0-\\u30fc\\u4e00-\\u9fff\\uac00-\\ud7af';
// Digits may lead an Ink identifier, but an entirely numeric name is invalid.
const identifier = `(?![0-9]+(?![${identifierCharacters}]))[${identifierCharacters}]+`;

module.exports = { identifierCharacters, identifier };
