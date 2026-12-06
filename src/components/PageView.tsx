import { useEffect, useRef, useState } from 'react';
import type * as Y from 'yjs';
import type { Editor } from '@tiptap/react';
import { PageEditor } from '../editor/Editor';
import { convertToDatabase, getPage, loadPageDoc, sortedProps, updatePage, useStoreVersion, type Page } from '../lib/store';
import { backlinks, onIndexChange } from '../lib/indexer';
import { BUILTIN_TEMPLATES, createFromUserTemplate, userTemplates } from '../lib/templates';
import { getPageJSON, markdownToJSON, setPageJSON, titleResolver } from '../lib/content';
import { DatabaseView, PropValue } from './DatabaseView';
import { Icon, IconPicker, PageIcon } from './ui';
import { VoiceRecorder } from './Voice';
import { openPage } from '../lib/router';
import { purgePage } from '../lib/store';

export function PageView({ id }: { id: string }) {
  useStoreVersion();
  const page = getPage(id);
  const [doc, setDoc] = useState<Y.Doc | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [dictating, setDictating] = useState(false);

  useEffect(() => {
    let live = true;
    setDoc(null);
    loadPageDoc(id).then((d) => live && setDoc(d));
    return () => {
      live = false;
    };
  }, [id]);

  if (!page) {
    return (
      <div className="empty-state">
        <h1>This page doesn’t exist</h1>
        <p>It may have been deleted permanently, or it hasn’t synced to this device yet.</p>
      </div>
    );
  }

  return (
    <article className={'page' + (page.kind === 'database' ? ' is-database' : '')}>
      {page.deletedAt && (
        <div className="banner warn">
          This page is in the trash.
          <button className="text-btn" onClick={() => import('../lib/store').then((s) => s.restorePage(id))}>
            Restore
          </button>
          <button
            className="text-btn danger"
            onClick={() => {
              if (confirm('Delete this page permanently? This cannot be undone.')) {
                purgePage(id);
                location.hash = '#/trash';
              }
            }}
          >
            Delete permanently
          </button>
        </div>
      )}
      {page.isTemplate && <div className="banner">This is a template. New pages made from it start with this content and these properties.</div>}
      <PageHeader page={page} onDictate={() => setDictating(true)} editor={editor} />
      {page.dbId && <RowProperties page={page} />}
      {doc && (
        <>
          <PageEditor key={id} pageId={id} doc={doc} onReady={setEditor} onDictate={() => setDictating(true)} />
          {page.kind === 'page' && editor && <StartOptions page={page} editor={editor} />}
        </>
      )}
      {page.kind === 'database' && <DatabaseView db={page} />}
      <Backlinks id={id} />
      {dictating && (
        <VoiceRecorder
          title="Dictate into this page"
          actionLabel="Insert text"
          onClose={() => setDictating(false)}
          onText={(text) => {
            setDictating(false);
            if (editor && text) editor.chain().focus().insertContent(text + ' ').run();
          }}
        />
      )}
    </article>
  );
}

function PageHeader({ page, onDictate, editor }: { page: Page; onDictate: () => void; editor: Editor | null }) {
  const [title, setTitle] = useState(page.title);
  const [iconAnchor, setIconAnchor] = useState<HTMLElement | null>(null);
  const focused = useRef(false);
  const ta = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!focused.current) setTitle(page.title);
  }, [page.title]);
  useEffect(() => {
    const el = ta.current;
    if (el) {
      el.style.height = 'auto';
      el.style.height = el.scrollHeight + 'px';
    }
  }, [title]);
  useEffect(() => {
    // Focus the title of a brand-new page.
    if (!page.title && Date.now() - page.createdAt < 3000) ta.current?.focus();
  }, [page.id]);
  return (
    <header className="page-header">
      <div className="page-tools">
        <button className="ghost-btn" onClick={(e) => setIconAnchor(e.currentTarget)}>
          {page.icon ? 'Change icon' : 'Add icon'}
        </button>
        <button className="ghost-btn" onClick={onDictate}>
          <Icon name="mic" size={15} /> Dictate
        </button>
      </div>
      {page.icon && (
        <button className="page-icon-big" aria-label="Change icon" onClick={(e) => setIconAnchor(e.currentTarget)}>
          {page.icon}
        </button>
      )}
      {iconAnchor && (
        <IconPicker
          anchor={iconAnchor}
          onClose={() => setIconAnchor(null)}
          onPick={(v) => {
            updatePage(page.id, { icon: v });
            setIconAnchor(null);
          }}
        />
      )}
      <textarea
        ref={ta}
        className="page-title"
        rows={1}
        value={title}
        placeholder={page.kind === 'database' ? 'Untitled database' : 'Untitled'}
        aria-label="Page title"
        onFocus={() => (focused.current = true)}
        onBlur={() => (focused.current = false)}
        onChange={(e) => {
          const v = e.target.value.replace(/\n/g, '');
          setTitle(v);
          updatePage(page.id, { title: v });
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || (e.key === 'ArrowDown' && ta.current?.selectionStart === title.length)) {
            e.preventDefault();
            editor?.commands.focus('start');
          }
        }}
      />
    </header>
  );
}

function RowProperties({ page }: { page: Page }) {
  const db = getPage(page.dbId);
  if (!db) return null;
  return (
    <div className="row-props">
      <a className="row-parent" href={'#/p/' + db.id}>
        <PageIcon icon={db.icon} kind="database" /> {db.title || 'Untitled database'}
      </a>
      {sortedProps(db).map((def) => (
        <div className="row-prop" key={def.id}>
          <span className="row-prop-name">{def.name}</span>
          <div className="row-prop-value">
            <PropValue db={db} def={def} row={page} />
          </div>
        </div>
      ))}
    </div>
  );
}

/** Shown on an empty page: start from a template or turn the page into a database. */
function StartOptions({ page, editor }: { page: Page; editor: Editor }) {
  const [empty, setEmpty] = useState(editor.isEmpty);
  useEffect(() => {
    const f = () => setEmpty(editor.isEmpty);
    editor.on('update', f);
    return () => {
      editor.off('update', f);
    };
  }, [editor]);
  if (!empty || page.isTemplate) return null;
  const pageTpls = BUILTIN_TEMPLATES.filter((t) => t.kind === 'page');
  const dbTpls = BUILTIN_TEMPLATES.filter((t) => t.kind === 'database');
  const mine = userTemplates();
  return (
    <section className="start-options" aria-label="Start this page">
      <p>Start with a template, or just write.</p>
      <div className="chip-row">
        {pageTpls.map((t) => (
          <button
            key={t.id}
            className="chip-btn"
            onClick={async () => {
              if (!page.icon) updatePage(page.id, { icon: t.icon });
              if (!page.title && t.title) updatePage(page.id, { title: t.title() });
              await setPageJSON(page.id, markdownToJSON(t.markdown, titleResolver(true).resolve));
            }}
          >
            <span>{t.icon}</span> {t.name}
          </button>
        ))}
        {mine.map((t) => (
          <button
            key={t.id}
            className="chip-btn mine"
            onClick={async () => {
              if (!page.icon && t.icon) updatePage(page.id, { icon: t.icon });
              await setPageJSON(page.id, await getPageJSON(t.id));
            }}
          >
            <span>{t.icon || '📄'}</span> {t.title || 'Untitled template'}
          </button>
        ))}
      </div>
      <div className="chip-row">
        {dbTpls.map((t) => (
          <button
            key={t.id}
            className="chip-btn"
            onClick={() => {
              const schema = t.schema!();
              convertToDatabase(page.id, schema, t.views!(schema));
              if (!page.icon) updatePage(page.id, { icon: t.icon });
              if (!page.title) updatePage(page.id, { title: t.name });
            }}
          >
            <Icon name="database" size={15} /> {t.name}
          </button>
        ))}
        <button
          className="chip-btn"
          onClick={() => convertToDatabase(page.id, [{ id: 'tags', name: 'Tags', type: 'tags', options: [], order: 1 }], [{ id: 'table', name: 'Table', type: 'table', order: 1 }])}
        >
          <Icon name="database" size={15} /> Empty database
        </button>
      </div>
    </section>
  );
}

function Backlinks({ id }: { id: string }) {
  useStoreVersion();
  const [ids, setIds] = useState<string[]>([]);
  useEffect(() => {
    const load = () => backlinks(id).then(setIds);
    load();
    return onIndexChange(load);
  }, [id]);
  if (!ids.length) return null;
  return (
    <section className="backlinks" aria-label="Linked from">
      <h2>Linked from {ids.length === 1 ? '1 page' : ids.length + ' pages'}</h2>
      <ul>
        {ids.map((s) => {
          const p = getPage(s);
          return (
            <li key={s}>
              <a href={'#/p/' + s} onClick={(e) => (e.preventDefault(), openPage(s))}>
                <PageIcon icon={p?.icon ?? ''} kind={p?.kind ?? 'page'} /> {p?.title || 'Untitled'}
              </a>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export { createFromUserTemplate };
