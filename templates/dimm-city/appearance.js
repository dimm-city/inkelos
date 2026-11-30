/* Restore an explicit reader preference before paint. CSS handles System. */
try {
  const saved = localStorage.getItem('dimm-ink:appearance');
  if (saved === 'light' || saved === 'dark') document.documentElement.dataset.appearance = saved;
} catch { /* Storage is optional. */ }
