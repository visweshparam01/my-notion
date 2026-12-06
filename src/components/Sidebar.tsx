import { useState, type DragEvent } from 'react';
import { childrenOf, createPage, getPage, movePage, trashPage, updatePage, useStoreVersion, type Page } from '../lib/store';
import { go, openPage, useRoute } from '../lib/router';
import { useSyncState } from '../lib/sync';
import { Icon, MenuButton, PageIcon, toast } from './ui';
import { saveAsTemplate } from '../lib/templates';
import { exportPageMarkdown } from '../lib/backup';

const expandedKey = 'expanded';
const loadExpanded = () => new Set<string>(JSON.parse(localStorage.getItem(expandedKey) || '[]'));

export function Sidebar({ onSearch, onNavigate, onMove }: { onSearch: () => void; onNavigate: () => void; onMove: (id: string) => void }) {
  useStoreVersion();
  const route = useRoute();
  const [expanded, setExpanded] = useState(loadExpanded);
  const [dropRoot, setDropRoot] = useState(false);
  const toggle = (id: string, open?: boolean) => {
    const n = new Set(expanded);
    (open ?? !n.has(id)) ? n.add(id) : n.delete(id);
    setExpanded(n);
    localStorage.setItem(expandedKey, JSON.stringify([...n]));
  };
  const roots = childrenOf(null);
  const newPage = (parentId: string | null) => {
    const id = createPage({ parentId });
    if (parentId) toggle(parentId, true);
    openPage(id);
    onNavigate();
  };
  const nav = (path: string) => {
    go(path);
    onNavigate();
  };
  const activeId = route.name === 'page' ? route.id : null;

  return (
    <nav className="sidebar" aria-label="Workspace">
      <div className="sidebar-head">
        <a className="brand" href="#/" onClick={onNavigate}>
          <svg viewBox="0 0 32 32" width="22" height="22" aria-hidden="true">
            <g stroke="currentColor" strokeWidth="1.6" opacity=".55">
              <line x1="9" y1="10" x2="21" y2="8" />
              <line x1="9" y1="10" x2="15" y2="22" />
              <line x1="21" y1="8" x2="15" y2="22" />
            </g>
            <circle cx="9" cy="10" r="3" fill="currentColor" />
            <circle cx="21" cy="8" r="2.2" fill="currentColor" />
            <circle cx="15" cy="22" r="3.6" fill="currentColor" />
          </svg>
          <span>Commonplace</span>
        </a>
        <SyncDot />
      </div>
      <button className="search-trigger" onClick={onSearch}>
        <Icon name="search" size={16} />
        <span>Search</span>
        <kbd>Ctrl K</kbd>
      </button>
      <div className="nav-group">
        <NavLink icon="graph" label="Graph" active={route.name === 'graph'} onClick={() => nav('graph')} />
        <NavLink icon="check" label="Tasks" active={route.name === 'tasks'} onClick={() => nav('tasks')} />
        <NavLink icon="template" label="Templates" active={route.name === 'templates'} onClick={() => nav('templates')} />
      </div>

      <div className="tree-head">
        <span>Pages</span>
        <button className="icon-btn sm" aria-label="New page" title="New page" onClick={() => newPage(null)}>
          <Icon name="plus" size={16} />
        </button>
      </div>
      <div
        className={'tree' + (dropRoot ? ' drop-root' : '')}
        onDragOver={(e) => {
          if (e.target === e.currentTarget) {
            e.preventDefault();
            setDropRoot(true);
          }
        }}
        onDragLeave={() => setDropRoot(false)}
        onDrop={(e) => {
          setDropRoot(false);
          const id = e.dataTransfer.getData('text/page-id');
          if (id && e.target === e.currentTarget) movePage(id, null);
        }}
      >
        {roots.map((p) => (
          <TreeItem key={p.id} page={p} depth={0} expanded={expanded} toggle={toggle} activeId={activeId} onNew={newPage} onNavigate={onNavigate} onMove={onMove} />
        ))}
        {!roots.length && <p className="tree-empty">No pages yet. Add one with the + button.</p>}
      </div>

      <div className="nav-group bottom">
        <NavLink icon="trash" label="Trash" active={route.name === 'trash'} onClick={() => nav('trash')} />
        <NavLink icon="settings" label="Settings & sync" active={route.name === 'settings'} onClick={() => nav('settings')} />
      </div>
    </nav>
  );
}

function NavLink({ icon, label, active, onClick }: { icon: string; label: string; active: boolean; onClick: () => void }) {
  return (
    <button className={'nav-link' + (active ? ' active' : '')} onClick={onClick} aria-current={active ? 'page' : undefined}>
      <Icon name={icon} size={17} />
      <span>{label}</span>
    </button>
  );
}

function SyncDot() {
  const s = useSyncState();
  const text: Record<string, string> = {
    off: 'Sync not set up',
    'signed-out': 'Google Drive not connected',
    idle: s.lastSync ? 'Synced ' + new Date(s.lastSync).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Synced',
    syncing: 'Syncing…',
    offline: 'Offline — changes are saved on this device',
    'needs-auth': 'Sync paused — reconnect Google Drive',
    error: 'Sync problem: ' + s.message,
  };
  return (
    <button className={'sync-dot ' + s.phase} title={text[s.phase]} aria-label={text[s.phase]} onClick={() => go('settings')}>
      <Icon name="cloud" size={17} />
    </button>
  );
}

function TreeItem(props: {
  page: Page;
  depth: number;
  expanded: Set<string>;
  toggle: (id: string, open?: boolean) => void;
  activeId: string | null;
  onNew: (parentId: string) => void;
  onNavigate: () => void;
  onMove: (id: string) => void;
}) {
  const { page, depth, expanded, toggle, activeId } = props;
  const kids = childrenOf(page.id);
  const open = expanded.has(page.id);
  const [drop, setDrop] = useState<'before' | 'inside' | 'after' | null>(null);

  const zone = (e: DragEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const y = (e.clientY - r.top) / r.height;
    return y < 0.28 ? 'before' : y > 0.72 ? 'after' : 'inside';
  };
  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const id = e.dataTransfer.getData('text/page-id');
    const where = drop;
    setDrop(null);
    if (!id || id === page.id) return;
    if (where === 'inside') {
      movePage(id, page.id);
      toggle(page.id, true);
      return;
    }
    const siblings = childrenOf(page.parentId);
    const i = siblings.findIndex((s) => s.id === page.id);
    const neighbour = where === 'before' ? siblings[i - 1] : siblings[i + 1];
    const order = neighbour ? (page.order + neighbour.order) / 2 : page.order + (where === 'before' ? -1 : 1);
    movePage(id, page.parentId, order);
  };

  return (
    <div className="tree-node">
      <div
        className={'tree-row' + (activeId === page.id ? ' active' : '') + (drop ? ' drop-' + drop : '')}
        style={{ paddingLeft: 6 + depth * 14 }}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData('text/page-id', page.id);
          e.dataTransfer.effectAllowed = 'move';
        }}
        onDragOver={(e) => {
          e.preventDefault();
          setDrop(zone(e));
        }}
        onDragLeave={() => setDrop(null)}
        onDrop={onDrop}
      >
        <button className={'twisty' + (open ? ' open' : '') + (kids.length ? '' : ' empty')} aria-label={open ? 'Collapse' : 'Expand'} onClick={() => toggle(page.id)}>
          <Icon name="chevron" size={14} />
        </button>
        <a
          className="tree-link"
          href={'#/p/' + page.id}
          onClick={props.onNavigate}
        >
          <PageIcon icon={page.icon} kind={page.kind} />
          <span className="tree-title">{page.title || 'Untitled'}</span>
        </a>
        <span className="tree-actions">
          <MenuButton
            label="Page actions"
            items={[
              { label: 'Add sub-page', icon: 'plus', onSelect: () => props.onNew(page.id) },
              { label: 'Move to…', icon: 'arrowRight', onSelect: () => props.onMove(page.id) },
              { label: 'Save as template', icon: 'template', onSelect: async () => (await saveAsTemplate(page.id), toast('Saved as template')) },
              { label: 'Export as Markdown', icon: 'download', onSelect: () => exportPageMarkdown(page.id) },
              'sep',
              { label: 'Move to trash', icon: 'trash', danger: true, onSelect: () => (trashPage(page.id), toast(`Moved “${page.title || 'Untitled'}” to trash`)) },
            ]}
          />
          <button className="icon-btn sm" aria-label="Add sub-page" title="Add sub-page" onClick={() => props.onNew(page.id)}>
            <Icon name="plus" size={15} />
          </button>
        </span>
      </div>
      {open && kids.map((k) => <TreeItem key={k.id} {...props} page={k} depth={depth + 1} />)}
    </div>
  );
}

/** Dialog body for "Move to…" — works on touch screens where drag and drop does not. */
export function MoveTo({ id, onDone }: { id: string; onDone: () => void }) {
  useStoreVersion();
  const [q, setQ] = useState('');
  const page = getPage(id);
  const isInside = (cand: Page): boolean => {
    let p: Page | undefined = cand;
    const seen = new Set<string>();
    while (p && !seen.has(p.id)) {
      if (p.id === id) return true;
      seen.add(p.id);
      p = getPage(p.parentId);
    }
    return false;
  };
  const all: Page[] = [];
  const walk = (pid: string | null, d: number) => childrenOf(pid).forEach((p) => (all.push({ ...p, order: d }), walk(p.id, d + 1)));
  walk(null, 0);
  const list = all.filter((p) => !isInside(p) && p.kind === 'page' && p.title.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="move-to">
      <input autoFocus className="field" placeholder="Find a page" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="move-list">
        <button className="menu-item" onClick={() => (movePage(id, null), onDone())} disabled={!page?.parentId}>
          <Icon name="arrowLeft" size={16} /> Top level
        </button>
        {list.map((p) => (
          <button key={p.id} className="menu-item" style={{ paddingLeft: 10 + (q ? 0 : p.order * 14) }} onClick={() => (movePage(id, p.id), onDone())}>
            <PageIcon icon={p.icon} kind={p.kind} /> {p.title || 'Untitled'}
          </button>
        ))}
      </div>
    </div>
  );
}

export { updatePage };
