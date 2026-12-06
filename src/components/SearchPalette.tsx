import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { search, type SearchHit } from '../lib/indexer';
import { createPage, getPage, livePages } from '../lib/store';
import { go, openPage } from '../lib/router';
import { PageIcon } from './ui';

interface Item { key: string; title: string; sub?: string; icon: React.ReactNode; run: () => void }

export function SearchPalette({ onClose }: { onClose: () => void }) {
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [i, setI] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => search(q).then((h) => live && (setHits(h), setI(0))), 80);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q]);
  useEffect(() => {
    list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
  }, [i]);

  const close = (fn: () => void) => () => {
    fn();
    onClose();
  };
  let items: Item[];
  if (!q.trim()) {
    const recent = livePages()
      .filter((p) => !p.isTemplate)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 7);
    items = [
      ...recent.map((p) => ({ key: p.id, title: p.title || 'Untitled', sub: 'Recently edited', icon: <PageIcon icon={p.icon} kind={p.kind} />, run: close(() => openPage(p.id)) })),
      { key: 'g', title: 'Open graph', icon: '◎', run: close(() => go('graph')) },
      { key: 't', title: 'Open tasks', icon: '☑', run: close(() => go('tasks')) },
      { key: 'n', title: 'New page', icon: '+', run: close(() => openPage(createPage())) },
    ];
  } else {
    items = hits.map((h) => {
      const p = getPage(h.id);
      return { key: h.id, title: h.title || 'Untitled', sub: h.snippet, icon: <PageIcon icon={p?.icon ?? ''} kind={p?.kind ?? 'page'} />, run: close(() => openPage(h.id)) };
    });
    items.push({ key: 'new', title: `Create page “${q.trim()}”`, icon: '+', run: close(() => openPage(createPage({ title: q.trim() }))) });
  }
  return createPortal(
    <div className="modal-backdrop palette-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="palette" role="dialog" aria-label="Search">
        <input
          autoFocus
          className="palette-input"
          placeholder="Search every page, row and note"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') (e.preventDefault(), setI((i + 1) % items.length));
            else if (e.key === 'ArrowUp') (e.preventDefault(), setI((i - 1 + items.length) % items.length));
            else if (e.key === 'Enter') items[i]?.run();
            else if (e.key === 'Escape') onClose();
          }}
          aria-label="Search"
        />
        <div className="palette-list" ref={list} role="listbox">
          {items.map((it, n) => (
            <button key={it.key} role="option" aria-selected={n === i} className={'palette-item' + (n === i ? ' active' : '')} onMouseMove={() => n !== i && setI(n)} onClick={it.run}>
              <span className="palette-icon">{it.icon}</span>
              <span className="palette-text">
                <span>{it.title}</span>
                {it.sub && <small>{renderSnippet(it.sub)}</small>}
              </span>
            </button>
          ))}
          {q.trim() && !hits.length && <p className="muted palette-empty">No pages contain “{q.trim()}”.</p>}
        </div>
      </div>
    </div>,
    document.body,
  );
}

function renderSnippet(s: string) {
  const parts = s.split(/(\[\[|\]\])/);
  let on = false;
  return parts.map((p, i) => {
    if (p === '[[') return (on = true), null;
    if (p === ']]') return (on = false), null;
    return on ? <mark key={i}>{p}</mark> : <span key={i}>{p}</span>;
  });
}
