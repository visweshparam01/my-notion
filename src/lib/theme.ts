export type Theme = 'system' | 'light' | 'dark';
export const getTheme = () => (localStorage.getItem('theme') as Theme) || 'system';
const mq = matchMedia('(prefers-color-scheme: dark)');
function resolve(t: Theme) {
  return t === 'dark' || (t === 'system' && mq.matches) ? 'dark' : 'light';
}
export function applyTheme(t: Theme) {
  localStorage.setItem('theme', t);
  const mode = resolve(t);
  document.documentElement.dataset.theme = mode;
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', mode === 'dark' ? '#131a26' : '#eef1f5');
}
export function toggleTheme() {
  applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
}
mq.addEventListener('change', () => getTheme() === 'system' && applyTheme('system'));
