/* Restore an explicit reader preference before paint. CSS handles System. */
/* The reader's appearance names a theme of the Dimm City core (tokens.css). */
window.dimmAppearance = mode => {
  document.documentElement.dataset.appearance = mode;
  document.documentElement.dataset.dcTheme = { light: 'paper', dark: 'neon' }[mode] || 'system';
};
try {
  const saved = localStorage.getItem('dimm-ink:appearance');
  if (saved === 'light' || saved === 'dark') window.dimmAppearance(saved);
} catch { /* Storage is optional. */ }
