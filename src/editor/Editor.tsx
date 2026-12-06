import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { EditorContent, useEditor, type Editor } from '@tiptap/react';
import Collaboration, { isChangeOrigin } from '@tiptap/extension-collaboration';
import type * as Y from 'yjs';
import { baseExtensions, insertImageFromFile, placeholderExt, suggestionExtensions } from './extensions';
import { setSuggestIndex, useSuggestState, type SuggestItem } from './suggest';
import { createPage, livePages, touchPage } from '../lib/store';
import { pickFiles } from '../lib/util';
import { Icon } from '../components/ui';
import { BUILTIN_TEMPLATES, createFromBuiltin } from '../lib/templates';

export interface EditorProps {
  pageId: string;
  doc: Y.Doc;
  onReady?: (e: Editor | null) => void;
  onDictate?: () => void;
}

function slashItems(pageId: string, onDictate?: () => void): SuggestItem[] {
  const block = (key: string, label: string, icon: string, hint: string, fn: (e: Editor) => void): SuggestItem => ({
    key,
    label,
    icon,
    hint,
    run: (editor, range) => {
      editor.chain().focus().deleteRange(range).run();
      fn(editor);
    },
  });
  return [
    block('text', 'Text', 'Aa', 'Plain paragraph', (e) => e.chain().focus().setParagraph().run()),
    block('h1', 'Heading 1', 'H1', 'Big section heading', (e) => e.chain().focus().setHeading({ level: 1 }).run()),
    block('h2', 'Heading 2', 'H2', 'Medium heading', (e) => e.chain().focus().setHeading({ level: 2 }).run()),
    block('h3', 'Heading 3', 'H3', 'Small heading', (e) => e.chain().focus().setHeading({ level: 3 }).run()),
    block('todo', 'To-do list', '☐', 'Checklist with optional deadlines', (e) => e.chain().focus().toggleTaskList().run()),
    block('bullet', 'Bulleted list', '•', 'Simple list', (e) => e.chain().focus().toggleBulletList().run()),
    block('number', 'Numbered list', '1.', 'Ordered list', (e) => e.chain().focus().toggleOrderedList().run()),
    block('quote', 'Quote', '❝', 'Quoted text', (e) => e.chain().focus().toggleBlockquote().run()),
    block('code', 'Code', '</>', 'Code with syntax highlighting', (e) => e.chain().focus().toggleCodeBlock().run()),
    block('table', 'Table', '▦', '3 × 3 table', (e) => e.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()),
    block('divider', 'Divider', '—', 'Horizontal line', (e) => e.chain().focus().setHorizontalRule().run()),
    block('image', 'Image', '🖼', 'Upload from this device', async (e) => {
      const [f] = await pickFiles('image/*');
      if (f) insertImageFromFile(e, f);
    }),
    {
      key: 'link',
      label: 'Link to page',
      icon: '[[',
      hint: 'Connect this thought to another page',
      run: (editor, range) => editor.chain().focus().deleteRange(range).insertContent('[[').run(),
    },
    block('subpage', 'Sub-page', '📄', 'New page inside this one', (e) => {
      const id = createPage({ parentId: pageId });
      e.chain().focus().insertContent([{ type: 'pageLink', attrs: { id } }, { type: 'text', text: ' ' }]).run();
    }),
    block('database', 'Database', '🗃', 'Table, board and calendar inside this page', (e) => {
      const id = createPage({ parentId: pageId, kind: 'database', title: 'Untitled database' });
      e.chain().focus().insertContent([{ type: 'pageLink', attrs: { id } }, { type: 'text', text: ' ' }]).run();
    }),
    block('tasks-db', 'Task tracker', '✅', 'Database with status and deadlines', async (e) => {
      const id = await createFromBuiltin(BUILTIN_TEMPLATES.find((x) => x.id === 'tasks-db')!, pageId);
      e.chain().focus().insertContent([{ type: 'pageLink', attrs: { id } }, { type: 'text', text: ' ' }]).run();
    }),
    ...(onDictate ? [block('voice', 'Dictate', '🎙', 'Speak and insert the text here', () => onDictate())] : []),
  ];
}

function linkItems(query: string, selfId: string): SuggestItem[] {
  const q = query.trim().toLowerCase();
  const pages = livePages().filter((p) => !p.isTemplate && p.id !== selfId);
  const scored = pages
    .map((p) => {
      const t = (p.title || 'Untitled').toLowerCase();
      const score = !q ? p.updatedAt : t === q ? 1e15 : t.startsWith(q) ? 1e14 + p.updatedAt : t.includes(q) ? 1e13 + p.updatedAt : -1;
      return { p, score };
    })
    .filter((x) => x.score >= 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 8);
  const insert = (id: string) => (editor: Editor, range: { from: number; to: number }) =>
    editor
      .chain()
      .focus()
      .deleteRange(range)
      .insertContent([{ type: 'pageLink', attrs: { id } }, { type: 'text', text: ' ' }])
      .run();
  const items: SuggestItem[] = scored.map(({ p }) => ({ key: p.id, label: p.title || 'Untitled', icon: p.icon || (p.kind === 'database' ? '🗃' : '📄'), hint: p.dbId ? 'Database row' : undefined, run: insert(p.id) }));
  if (q && !pages.some((p) => p.title.toLowerCase() === q)) {
    items.push({
      key: '__new',
      label: `Create “${query.trim()}”`,
      icon: '+',
      hint: 'New page, linked here',
      run: (editor, range) => insert(createPage({ title: query.trim(), parentId: null }))(editor, range),
    });
  }
  return items;
}

export function PageEditor({ pageId, doc, onReady, onDictate }: EditorProps) {
  const dictateRef = useRef(onDictate);
  dictateRef.current = onDictate;
  const extensions = useMemo(
    () => [
      ...baseExtensions(),
      Collaboration.configure({ fragment: doc.getXmlFragment('content') }),
      placeholderExt(),
      ...suggestionExtensions({
        slashItems: (q) => {
          const all = slashItems(pageId, dictateRef.current ? () => dictateRef.current?.() : undefined);
          const s = q.toLowerCase();
          return all.filter((i) => i.label.toLowerCase().includes(s) || i.key.includes(s));
        },
        linkItems: (q) => linkItems(q, pageId),
      }),
    ],
    [doc, pageId],
  );
  const editor = useEditor(
    {
      extensions,
      editorProps: { attributes: { class: 'prose', spellcheck: 'true', 'aria-label': 'Page content' } },
      onUpdate: ({ transaction }) => {
        // Only local typing marks the page as edited; deferred so it never runs during a React render.
        if (transaction.docChanged && !isChangeOrigin(transaction)) queueMicrotask(() => touchPage(pageId));
      },
    },
    [extensions],
  );
  useEffect(() => {
    onReady?.(editor);
    return () => onReady?.(null);
  }, [editor]);

  if (!editor) return null;
  return (
    <div className="editor-wrap">
      <TableBar editor={editor} />
      <EditorContent editor={editor} />
      <SelectionBar editor={editor} />
      <SuggestPopup />
    </div>
  );
}

function useEditorTick(editor: Editor) {
  const [, set] = useState(0);
  useEffect(() => {
    const f = () => set((x) => x + 1);
    editor.on('transaction', f);
    editor.on('blur', f);
    editor.on('focus', f);
    return () => {
      editor.off('transaction', f);
      editor.off('blur', f);
      editor.off('focus', f);
    };
  }, [editor]);
}

function TableBar({ editor }: { editor: Editor }) {
  useEditorTick(editor);
  if (!editor.isActive('table')) return null;
  const c = () => editor.chain().focus();
  return (
    <div className="table-bar" role="toolbar" aria-label="Table">
      <button onClick={() => c().addRowAfter().run()}>Add row</button>
      <button onClick={() => c().addColumnAfter().run()}>Add column</button>
      <button onClick={() => c().deleteRow().run()}>Delete row</button>
      <button onClick={() => c().deleteColumn().run()}>Delete column</button>
      <button onClick={() => c().toggleHeaderRow().run()}>Header row</button>
      <button className="danger" onClick={() => c().deleteTable().run()}>
        Delete table
      </button>
    </div>
  );
}

function SelectionBar({ editor }: { editor: Editor }) {
  useEditorTick(editor);
  const { state, view } = editor;
  const { from, to, empty } = state.selection;
  const show = editor.isFocused && !empty && !editor.isActive('codeBlock') && !(state.selection as any).node;
  if (!show) return null;
  const a = view.coordsAtPos(from);
  const b = view.coordsAtPos(to);
  const left = Math.max(8, Math.min((a.left + b.left) / 2 - 150, window.innerWidth - 310));
  const top = a.top - 46 < 8 ? b.bottom + 8 : a.top - 46;
  const btn = (label: string, active: boolean, run: () => void, content: React.ReactNode) => (
    <button aria-label={label} title={label} className={active ? 'on' : ''} onMouseDown={(e) => e.preventDefault()} onClick={run}>
      {content}
    </button>
  );
  const c = () => editor.chain().focus();
  return createPortal(
    <div className="selection-bar" style={{ left, top }} role="toolbar" aria-label="Formatting">
      {btn('Bold', editor.isActive('bold'), () => c().toggleBold().run(), <b>B</b>)}
      {btn('Italic', editor.isActive('italic'), () => c().toggleItalic().run(), <i>I</i>)}
      {btn('Strikethrough', editor.isActive('strike'), () => c().toggleStrike().run(), <s>S</s>)}
      {btn('Inline code', editor.isActive('code'), () => c().toggleCode().run(), <code>{'<>'}</code>)}
      {btn('Heading 1', editor.isActive('heading', { level: 1 }), () => c().toggleHeading({ level: 1 }).run(), 'H1')}
      {btn('Heading 2', editor.isActive('heading', { level: 2 }), () => c().toggleHeading({ level: 2 }).run(), 'H2')}
      {btn('Web link', editor.isActive('link'), () => {
        if (editor.isActive('link')) return c().unsetLink().run();
        const url = prompt('Link address');
        if (url) c().setLink({ href: /^https?:|^mailto:/.test(url) ? url : 'https://' + url }).run();
      }, <Icon name="link" size={16} />)}
    </div>,
    document.body,
  );
}

function SuggestPopup() {
  const s = useSuggestState();
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    listRef.current?.querySelector('.active')?.scrollIntoView({ block: 'nearest' });
  }, [s.index]);
  if (!s.open || !s.rect) return null;
  const below = s.rect.bottom + 320 < window.innerHeight;
  const style = {
    left: Math.max(8, Math.min(s.rect.left, window.innerWidth - 300)),
    ...(below ? { top: s.rect.bottom + 6 } : { bottom: window.innerHeight - s.rect.top + 6 }),
  };
  return createPortal(
    <div className="suggest" style={style} ref={listRef} role="listbox" aria-label={s.kind === 'slash' ? 'Insert block' : 'Link to page'}>
      {!s.items.length && <div className="suggest-empty">{s.kind === 'slash' ? 'No matching block' : 'Type a page name'}</div>}
      {s.items.map((it, i) => (
        <button
          key={it.key}
          role="option"
          aria-selected={i === s.index}
          className={'suggest-item' + (i === s.index ? ' active' : '')}
          onMouseDown={(e) => e.preventDefault()}
          onMouseMove={() => i !== s.index && setSuggestIndex(i)}
          onClick={() => s.pick(i)}
        >
          <span className="suggest-icon">{it.icon}</span>
          <span className="suggest-text">
            <span>{it.label}</span>
            {it.hint && <small>{it.hint}</small>}
          </span>
        </button>
      ))}
    </div>,
    document.body,
  );
}
