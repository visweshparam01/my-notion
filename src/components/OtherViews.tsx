import { useEffect, useState } from 'react';
import { getPage, purgePage, restorePage, trashedRoots, useStoreVersion, persistent } from '../lib/store';
import { openPage } from '../lib/router';
import { BUILTIN_TEMPLATES, createFromBuiltin, createFromUserTemplate, userTemplates } from '../lib/templates';
import { connectGitHub, defaultRepo, disconnectGitHub, getRepo, isConnected, syncNow, tokenUrl, useSyncState } from '../lib/sync';
import { cacheSize, clearUploadedCache } from '../lib/blobs';
import { createBackup, exportAllMarkdown, importMarkdown, restoreBackup } from '../lib/backup';
import { VOICE_MODELS, setVoiceModel, voiceModel } from '../lib/voice';
import { pickFiles } from '../lib/util';
import { applyTheme, getTheme, type Theme } from '../lib/theme';
import { Icon, PageIcon, toast } from './ui';

/* ---------------------------------------------------------------- trash */

export function TrashView() {
  useStoreVersion();
  const items = trashedRoots();
  return (
    <div className="list-page">
      <header className="list-head">
        <h1>Trash</h1>
        <p className="muted">Deleted pages stay here until you delete them permanently. Sub-pages and database rows come back with their parent.</p>
      </header>
      {!items.length && <p className="empty-note">Trash is empty.</p>}
      {items.length > 0 && (
        <ul className="trash-list">
          {items.map((p) => (
            <li key={p.id}>
              <a href={'#/p/' + p.id}>
                <PageIcon icon={p.icon} kind={p.kind} /> {p.title || 'Untitled'}
              </a>
              <span className="muted small">{p.dbId ? 'Row in ' + (getPage(p.dbId)?.title || 'a database') + ', ' : ''}deleted {new Date(p.deletedAt!).toLocaleDateString()}</span>
              <span className="trash-actions">
                <button className="ghost-btn" onClick={() => (restorePage(p.id), toast(`Restored “${p.title || 'Untitled'}”`))}>
                  <Icon name="restore" size={15} /> Restore
                </button>
                <button
                  className="ghost-btn danger"
                  onClick={() => confirm(`Delete “${p.title || 'Untitled'}” and everything inside it permanently? This cannot be undone.`) && purgePage(p.id)}
                >
                  Delete permanently
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {items.length > 1 && (
        <button
          className="text-btn danger"
          onClick={() => confirm(`Permanently delete all ${items.length} pages in the trash? This cannot be undone.`) && items.forEach((p) => purgePage(p.id))}
        >
          Empty trash
        </button>
      )}
    </div>
  );
}

/* ------------------------------------------------------------ templates */

export function TemplatesView() {
  useStoreVersion();
  const mine = userTemplates();
  const use = async (fn: () => Promise<string>) => openPage(await fn());
  return (
    <div className="list-page">
      <header className="list-head">
        <h1>Templates</h1>
        <p className="muted">Start a page from a template. To make your own, open any page’s menu and choose Save as template.</p>
      </header>
      <h2 className="section-title">Pages</h2>
      <div className="template-grid">
        {BUILTIN_TEMPLATES.filter((t) => t.kind === 'page').map((t) => (
          <button key={t.id} className="template-card" onClick={() => use(() => createFromBuiltin(t, null))}>
            <span className="template-icon">{t.icon}</span>
            <strong>{t.name}</strong>
            <span>{t.description}</span>
          </button>
        ))}
      </div>
      <h2 className="section-title">Databases</h2>
      <div className="template-grid">
        {BUILTIN_TEMPLATES.filter((t) => t.kind === 'database').map((t) => (
          <button key={t.id} className="template-card" onClick={() => use(() => createFromBuiltin(t, null))}>
            <span className="template-icon">{t.icon}</span>
            <strong>{t.name}</strong>
            <span>{t.description}</span>
          </button>
        ))}
      </div>
      <h2 className="section-title">Your templates</h2>
      {!mine.length && <p className="empty-note">None yet.</p>}
      <div className="template-grid">
        {mine.map((t) => (
          <div key={t.id} className="template-card mine">
            <span className="template-icon">{t.icon || '📄'}</span>
            <strong>{t.title || 'Untitled template'}</strong>
            <span className="template-actions">
              <button className="primary-btn sm" onClick={() => use(() => createFromUserTemplate(t.id, null))}>
                Use
              </button>
              <button className="ghost-btn" onClick={() => openPage(t.id)}>
                Edit
              </button>
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------- settings */

export function SettingsView() {
  const sync = useSyncState();
  const [repo, setRepo] = useState(getRepo() || defaultRepo());
  const [token, setToken] = useState('');
  const [theme, setTheme] = useState<Theme>(getTheme());
  const [model, setModel] = useState(voiceModel());
  const [cache, setCache] = useState<{ count: number; bytes: number; notUploaded: number } | null>(null);
  const [storage, setStorage] = useState<string>('');
  const [busy, setBusy] = useState('');
  useEffect(() => {
    cacheSize().then(setCache);
    navigator.storage?.estimate?.().then((e) => setStorage(`${((e.usage ?? 0) / 1e6).toFixed(1)} MB used on this device`));
  }, [busy]);
  const run = async (label: string, fn: () => Promise<unknown>, done?: string) => {
    setBusy(label);
    try {
      await fn();
      if (done) toast(done);
    } catch (e: any) {
      toast(e?.message ?? String(e), 'error');
    } finally {
      setBusy('');
    }
  };
  const lastBackup = Number(localStorage.getItem('lastBackup') || 0);

  return (
    <div className="list-page settings">
      <header className="list-head">
        <h1>Settings & sync</h1>
      </header>

      <section className="settings-block">
        <h2>Sync with GitHub</h2>
        <p className="muted">
          Your notes stay on this device and work offline. When connected, they are copied to a private GitHub repository that only you can see, and
          merged with your other devices. Connect your phone and PC to the same repository and they stay in step.
        </p>
        {!persistent && <p className="error-text">This browser cannot store data permanently here. Use Chrome or Edge, and make sure you are not in a private window.</p>}
        {!isConnected() || sync.phase === 'needs-auth' ? (
          <>
            <label>
              <span>Private repository</span>
              <input className="field" value={repo} onChange={(e) => setRepo(e.target.value)} placeholder="your-username/my-notion-data" spellCheck={false} autoCapitalize="off" />
            </label>
            <label>
              <span>Access token</span>
              <input
                className="field"
                type="password"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder="github_pat_…"
                autoComplete="off"
                spellCheck={false}
              />
              <small className="muted">
                <a href={tokenUrl()} target="_blank" rel="noreferrer">
                  Create a token on GitHub
                </a>{' '}
                with access to this one repository and <b>Contents: Read and write</b>. It is kept only on this device. Steps are in SETUP.md.
              </small>
            </label>
          </>
        ) : (
          <p className="muted small">Connected to {getRepo()}.</p>
        )}
        <div className="sync-status">
          <span className={'status-pill ' + sync.phase}>{syncLabel(sync.phase)}</span>
          {sync.lastSync > 0 && <span className="muted small">Last synced {new Date(sync.lastSync).toLocaleString()}</span>}
          {sync.message && sync.phase !== 'idle' && <span className="error-text small">{sync.message}</span>}
        </div>
        <div className="button-row">
          {!isConnected() || sync.phase === 'needs-auth' ? (
            <button
              className="primary-btn"
              disabled={!repo.trim() || !token.trim() || !!busy}
              onClick={() =>
                run(
                  'connect',
                  async () => {
                    await connectGitHub(repo, token);
                    setToken('');
                  },
                  'GitHub sync connected',
                )
              }
            >
              {isConnected() ? 'Reconnect' : 'Connect'}
            </button>
          ) : (
            <>
              <button className="primary-btn" disabled={sync.phase === 'syncing'} onClick={() => syncNow()}>
                Sync now
              </button>
              <button className="ghost-btn" onClick={() => (disconnectGitHub(), setToken(''))}>
                Disconnect
              </button>
            </>
          )}
        </div>
      </section>

      <section className="settings-block">
        <h2>Appearance</h2>
        <div className="segmented" role="radiogroup" aria-label="Theme">
          {(['system', 'light', 'dark'] as Theme[]).map((t) => (
            <button key={t} role="radio" aria-checked={theme === t} className={theme === t ? 'on' : ''} onClick={() => (applyTheme(t), setTheme(t))}>
              {t === 'system' ? 'Match device' : t === 'light' ? 'Light' : 'Dark'}
            </button>
          ))}
        </div>
      </section>

      <section className="settings-block">
        <h2>Voice capture</h2>
        <p className="muted">Speech is turned into text on this device with Whisper. The model downloads once on first use, then works offline.</p>
        <div className="segmented" role="radiogroup" aria-label="Voice model">
          {VOICE_MODELS.map((m) => (
            <button key={m.id} role="radio" aria-checked={model === m.id} className={model === m.id ? 'on' : ''} onClick={() => (setVoiceModel(m.id), setModel(m.id))}>
              {m.label}
            </button>
          ))}
        </div>
      </section>

      <section className="settings-block">
        <h2>Backup</h2>
        <p className="muted">
          A backup file holds every page, database and image. Restoring merges it into what is here, so nothing current is lost.
          {lastBackup ? ` Last backup: ${new Date(lastBackup).toLocaleDateString()}.` : ''}
        </p>
        <div className="button-row">
          <button className="primary-btn" disabled={!!busy} onClick={() => run('backup', createBackup, 'Backup downloaded')}>
            <Icon name="download" size={16} /> Download backup
          </button>
          <button
            className="ghost-btn"
            disabled={!!busy}
            onClick={async () => {
              const [f] = await pickFiles('.zip');
              if (f) run('restore', () => restoreBackup(f), 'Backup restored');
            }}
          >
            <Icon name="upload" size={16} /> Restore from backup
          </button>
        </div>
      </section>

      <section className="settings-block">
        <h2>Markdown</h2>
        <p className="muted">Export uses [[wiki links]], so the folder opens in Obsidian too. Import accepts .md files or a .zip of them.</p>
        <div className="button-row">
          <button className="ghost-btn" disabled={!!busy} onClick={() => run('export', exportAllMarkdown, 'Markdown exported')}>
            <Icon name="download" size={16} /> Export everything
          </button>
          <button
            className="ghost-btn"
            disabled={!!busy}
            onClick={async () => {
              const files = await pickFiles('.md,.markdown,.txt,.zip', true);
              if (files.length) run('import', async () => {
                const ids = await importMarkdown(files);
                toast(`Imported ${ids.length} page${ids.length === 1 ? '' : 's'}`);
              });
            }}
          >
            <Icon name="upload" size={16} /> Import Markdown
          </button>
        </div>
      </section>

      <section className="settings-block">
        <h2>Storage on this device</h2>
        <p className="muted">
          {storage}
          {cache ? `. Images: ${cache.count} (${(cache.bytes / 1e6).toFixed(1)} MB), ${cache.notUploaded} not yet synced.` : ''}
        </p>
        <button
          className="ghost-btn"
          disabled={!cache || cache.count === cache.notUploaded}
          onClick={() => run('clear', clearUploadedCache, 'Freed space. Images download again when you open them.')}
        >
          Free space used by images already synced
        </button>
      </section>

      {busy && <p className="muted" role="status">Working…</p>}
    </div>
  );
}

function syncLabel(p: string) {
  return (
    {
      off: 'Not set up',
      idle: 'Connected',
      syncing: 'Syncing',
      offline: 'Offline',
      'needs-auth': 'Token expired or revoked',
      error: 'Problem',
    } as Record<string, string>
  )[p];
}
