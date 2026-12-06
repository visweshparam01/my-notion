import { useSyncExternalStore } from 'react';

export type Route =
  | { name: 'home' }
  | { name: 'page'; id: string }
  | { name: 'graph' }
  | { name: 'tasks' }
  | { name: 'trash' }
  | { name: 'templates' }
  | { name: 'settings' };

function parse(): Route {
  const h = location.hash.replace(/^#\/?/, '');
  const [a, b] = h.split('/');
  if (a === 'p' && b) return { name: 'page', id: b };
  if (a === 'graph' || a === 'tasks' || a === 'trash' || a === 'settings' || a === 'templates') return { name: a };
  return { name: 'home' };
}
let current = parse();
const ls = new Set<() => void>();
window.addEventListener('hashchange', () => {
  current = parse();
  ls.forEach((l) => l());
});
export const useRoute = () =>
  useSyncExternalStore(
    (l) => {
      ls.add(l);
      return () => ls.delete(l);
    },
    () => current,
  );
export const go = (path: string) => {
  location.hash = '#/' + path;
};
export const openPage = (id: string) => go('p/' + id);
