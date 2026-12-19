export function bindTheme(select: HTMLSelectElement): void {
  let theme = 'light';
  try { theme = localStorage.getItem('cambridge-theme') || theme; } catch { /* Storage may be unavailable. */ }
  if (!['system', 'dark', 'light'].includes(theme)) theme = 'system';
  const apply = (value: string) => {
    document.documentElement.dataset.theme = value;
    select.value = value;
  };
  apply(theme);
  select.addEventListener('change', () => {
    apply(select.value);
    try { localStorage.setItem('cambridge-theme', select.value); } catch { /* Theme remains session-local. */ }
  });
}
