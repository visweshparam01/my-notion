import { useEffect, useState } from 'react';
import { breadcrumbs, createPage, getPage, livePages, trashPage, useSaveState, useStoreVersion } from './lib/store';
import { go, openPage, useRoute } from './lib/router';
import { toggleTheme } from './lib/theme';
import { saveAsTemplate } from './lib/templates';
import { exportPageMarkdown } from './lib/backup';
import { createFromPage } from './lib/content';
import { MoveTo, Sidebar } from './components/Sidebar';
import { PageView } from './components/PageView';
import { GraphView } from './components/GraphView';
import { TasksView } from './components/TasksView';
import { SettingsView, TemplatesView, TrashView } from './components/OtherViews';
import { SearchPalette } from './components/SearchPalette';
import { QuickCapture } from './components/Voice';
import { Icon, MenuButton, Modal, PageIcon, Toasts, toast } from './components/ui';
import { getClientId } from './lib/sync';

export function App() {
  useStoreVersion();
  const route = useRoute();
  const [searchOpen, setSearchOpen] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const [moving, setMoving] = useState<string | null>(null);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && (e.key === 'k' || e.key === 'p')) {
        e.preventDefault();
        setSearchOpen(true);
      } else if (mod && e.altKey && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        openPage(createPage());
      }
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, []);
  useEffect(() => setNavOpen(false), [route]);

  let main: React.ReactNode;
  switch (route.name) {
    case 'page':
      main = <PageView id={route.id} />;
      break;
    case 'graph':
      main = <GraphView />;
      break;
    case 'tasks':
      main = <TasksView />;
      break;
    case 'trash':
      main = <TrashView />;
      break;
    case 'templates':
      main = <TemplatesView />;
      break;
    case 'settings':
      main = <SettingsView />;
      break;
    default:
      main = <Home />;
  }

  return (
    <div className={'app' + (navOpen ? ' nav-open' : '')}>
      <Sidebar onSearch={() => setSearchOpen(true)} onNavigate={() => setNavOpen(false)} onMove={setMoving} />
      <div className="scrim" onClick={() => setNavOpen(false)} />
      <div className="main">
        <TopBar onMenu={() => setNavOpen(true)} onMove={setMoving} onSearch={() => setSearchOpen(true)} />
        <main className={'content' + (route.name === 'graph' ? ' full' : '')} id="content">
          {main}
        </main>
      </div>
      <QuickCapture />
      {searchOpen && <SearchPalette onClose={() => setSearchOpen(false)} />}
      {moving && (
        <Modal title={`Move “${getPage(moving)?.title || 'Untitled'}” to`} onClose={() => setMoving(null)}>
          <MoveTo id={moving} onDone={() => setMoving(null)} />
        </Modal>
      )}
      <Toasts />
    </div>
  );
}

function TopBar({ onMenu, onMove, onSearch }: { onMenu: () => void; onMove: (id: string) => void; onSearch: () => void }) {
  const route = useRoute();
  const save = useSaveState();
  const page = route.name === 'page' ? getPage(route.id) : undefined;
  const crumbs = page ? breadcrumbs(page.id) : [];
  return (
    <header className="topbar">
      <button className="icon-btn mobile-only" aria-label="Open navigation" onClick={onMenu}>
        <Icon name="menu" />
      </button>
      <nav className="crumbs" aria-label="Breadcrumbs">
        {crumbs.map((c, i) => (
          <span key={c.id} className="crumb">
            {i > 0 && <span className="crumb-sep">/</span>}
            <a href={'#/p/' + c.id}>
              <PageIcon icon={c.icon} kind={c.kind} />
              <span>{c.title || 'Untitled'}</span>
            </a>
          </span>
        ))}
      </nav>
      <span className={'save-state ' + save} role="status">
        {save === 'saving' ? 'Saving…' : save === 'error' ? 'Not saved — retrying' : 'Saved'}
      </span>
      <button className="icon-btn mobile-only" aria-label="Search" onClick={onSearch}>
        <Icon name="search" />
      </button>
      <button className="icon-btn" aria-label="Switch light or dark mode" title="Switch light or dark mode" onClick={toggleTheme}>
        <Icon name="sun" className="when-dark" />
        <Icon name="moon" className="when-light" />
      </button>
      {page && (
        <MenuButton
          label="Page actions"
          items={[
            { label: 'Duplicate', icon: 'page', onSelect: async () => openPage(await createFromPage(page.id, { parentId: page.parentId, dbId: page.dbId, title: (page.title || 'Untitled') + ' (copy)' })) },
            { label: 'Move to…', icon: 'arrowRight', onSelect: () => onMove(page.id) },
            { label: 'Save as template', icon: 'template', onSelect: async () => (await saveAsTemplate(page.id), toast('Saved as template')) },
            { label: 'Export as Markdown', icon: 'download', onSelect: () => exportPageMarkdown(page.id) },
            'sep',
            {
              label: 'Move to trash',
              icon: 'trash',
              danger: true,
              onSelect: () => {
                const parent = page.parentId ?? page.dbId;
                trashPage(page.id);
                toast(`Moved “${page.title || 'Untitled'}” to trash`);
                parent ? openPage(parent) : go('');
              },
            },
          ]}
        />
      )}
    </header>
  );
}

function Home() {
  const pages = livePages().filter((p) => !p.isTemplate);
  const recent = [...pages].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 12);
  if (!pages.length) {
    return (
      <div className="welcome">
        <h1>A place for every thought, and the lines between them.</h1>
        <p>Write pages, keep databases of insights and tasks, and link ideas with [[ to grow your graph. Everything works offline.</p>
        <div className="button-row">
          <button className="primary-btn" onClick={() => openPage(createPage({ title: '' }))}>
            Create your first page
          </button>
          <button className="ghost-btn" onClick={() => go('templates')}>
            Start from a template
          </button>
        </div>
        <p className="muted small">
          Already use this on another device?{' '}
          <a href="#/settings">{getClientId() ? 'Connect Google Drive' : 'Set up sync'}</a> to bring your notes here.
        </p>
      </div>
    );
  }
  return (
    <div className="list-page">
      <header className="list-head">
        <h1>Recently edited</h1>
      </header>
      <ul className="recent-list">
        {recent.map((p) => (
          <li key={p.id}>
            <a href={'#/p/' + p.id}>
              <PageIcon icon={p.icon} kind={p.kind} />
              <span className="recent-title">{p.title || 'Untitled'}</span>
              <span className="muted small">{new Date(p.updatedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span>
            </a>
          </li>
        ))}
      </ul>
      <div className="button-row">
        <button className="primary-btn" onClick={() => openPage(createPage())}>
          <Icon name="plus" size={16} /> New page
        </button>
        <button className="ghost-btn" onClick={() => go('templates')}>
          From a template
        </button>
      </div>
    </div>
  );
}
