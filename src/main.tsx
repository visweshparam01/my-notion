import { createRoot } from 'react-dom/client';
import '@fontsource-variable/instrument-sans';
import '@fontsource-variable/newsreader';
import '@fontsource-variable/newsreader/opsz-italic.css';
import './styles.css';
import { initStore } from './lib/store';
import { initIndexer } from './lib/indexer';
import { initSync } from './lib/sync';
import { App } from './App';

const root = createRoot(document.getElementById('root')!);

(async () => {
  try {
    await initStore();
    await initIndexer();
    initSync();
    root.render(<App />);
    // Ask the browser not to evict our data when space runs low.
    navigator.storage?.persist?.().catch(() => {});
  } catch (e: any) {
    console.error(e);
    document.getElementById('root')!.innerHTML = `<div class="fatal"><h1>Commonplace could not start</h1><p>${String(e?.message ?? e)}</p><p>Use a recent version of Chrome or Edge. If the app is open in another tab, close that tab and reload.</p></div>`;
  }
})();
