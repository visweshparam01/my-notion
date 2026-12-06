import { Extension, Node, mergeAttributes, type AnyExtension, type Editor, type Range } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import StarterKit from '@tiptap/starter-kit';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { Table, TableRow, TableHeader, TableCell } from '@tiptap/extension-table';
import Image from '@tiptap/extension-image';
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';
import { Placeholder } from '@tiptap/extensions';
import Suggestion from '@tiptap/suggestion';
import { ySyncPluginKey } from '@tiptap/y-tiptap';
import { createLowlight } from 'lowlight';
import javascript from 'highlight.js/lib/languages/javascript';
import typescript from 'highlight.js/lib/languages/typescript';
import python from 'highlight.js/lib/languages/python';
import json from 'highlight.js/lib/languages/json';
import bash from 'highlight.js/lib/languages/bash';
import css from 'highlight.js/lib/languages/css';
import xml from 'highlight.js/lib/languages/xml';
import sql from 'highlight.js/lib/languages/sql';
import java from 'highlight.js/lib/languages/java';
import cpp from 'highlight.js/lib/languages/cpp';
import go from 'highlight.js/lib/languages/go';
import rust from 'highlight.js/lib/languages/rust';
import markdown from 'highlight.js/lib/languages/markdown';
import yaml from 'highlight.js/lib/languages/yaml';
import { getPage, subscribe, titleOf } from '../lib/store';
import { getBlobUrl, saveBlob } from '../lib/blobs';
import { uid } from '../lib/util';
import { makeRender, type SuggestItem } from './suggest';

export const lowlight = createLowlight();
const LANGS: Record<string, any> = { javascript, typescript, python, json, bash, css, html: xml, sql, java, cpp, go, rust, markdown, yaml };
for (const [k, v] of Object.entries(LANGS)) lowlight.register(k, v);
export const CODE_LANGUAGES = ['plain', ...Object.keys(LANGS)];

/* ------------------------------------------------------------- page link */

export const PageLink = Node.create({
  name: 'pageLink',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return {
      id: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-id'),
        renderHTML: (a) => ({ 'data-id': a.id }),
      },
    };
  },
  parseHTML() {
    return [{ tag: 'span[data-page-link]' }];
  },
  renderHTML({ HTMLAttributes, node }) {
    return ['span', mergeAttributes(HTMLAttributes, { 'data-page-link': '' }), titleOf(node.attrs.id)];
  },
  renderText({ node }) {
    return `[[${titleOf(node.attrs.id)}]]`;
  },
  addNodeView() {
    return ({ node }) => {
      let id: string = node.attrs.id;
      const dom = document.createElement('a');
      dom.className = 'page-link';
      dom.contentEditable = 'false';
      const render = () => {
        const p = getPage(id);
        dom.href = '#/p/' + id;
        dom.textContent = p ? p.title || 'Untitled' : 'Missing page';
        dom.classList.toggle('is-missing', !p || !!p.deletedAt);
      };
      render();
      dom.addEventListener('click', (e) => {
        e.preventDefault();
        location.hash = '#/p/' + id;
      });
      const unsub = subscribe(render);
      return {
        dom,
        update: (n) => {
          if (n.type.name !== 'pageLink') return false;
          id = n.attrs.id;
          render();
          return true;
        },
        destroy: () => {
          unsub();
        },
      };
    };
  },
});

/* ---------------------------------------------------- task with deadline */

function openDatePicker(anchor: HTMLElement, value: string | null, onPick: (v: string | null) => void) {
  const input = document.createElement('input');
  input.type = 'date';
  input.value = value ?? '';
  const r = anchor.getBoundingClientRect();
  Object.assign(input.style, { position: 'fixed', left: r.left + 'px', top: r.bottom + 'px', opacity: '0', width: '1px', height: '1px' });
  document.body.appendChild(input);
  const done = () => setTimeout(() => input.remove(), 0);
  input.addEventListener('change', () => {
    onPick(input.value || null);
    done();
  });
  input.addEventListener('blur', done);
  input.focus();
  try {
    input.showPicker();
  } catch {
    /* older browsers: input is focused, keyboard entry works */
  }
}

const dueLabel = (iso: string) => {
  const today = new Date();
  const t = new Date(today.getTime() - today.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const tm = new Date(Date.now() + 86400000);
  const tmISO = new Date(tm.getTime() - tm.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  if (iso === t) return 'Today';
  if (iso === tmISO) return 'Tomorrow';
  return new Date(iso + 'T00:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};

export const TaskItemX = TaskItem.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      taskId: {
        default: null,
        parseHTML: (el: HTMLElement) => el.getAttribute('data-task-id'),
        renderHTML: (a: any) => (a.taskId ? { 'data-task-id': a.taskId } : {}),
      },
      due: {
        default: null,
        parseHTML: (el: HTMLElement) => el.getAttribute('data-due'),
        renderHTML: (a: any) => (a.due ? { 'data-due': a.due } : {}),
      },
    };
  },
  addNodeView() {
    return ({ node, getPos, editor }) => {
      let current = node;
      const li = document.createElement('li');
      li.dataset.type = 'taskItem';
      const label = document.createElement('label');
      label.contentEditable = 'false';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.setAttribute('aria-label', 'Mark task done');
      label.append(cb);
      const content = document.createElement('div');
      content.className = 'task-content';
      const due = document.createElement('button');
      due.type = 'button';
      due.className = 'due-chip';
      due.contentEditable = 'false';
      li.append(label, content, due);

      const setAttrs = (attrs: Record<string, unknown>) => {
        const pos = getPos();
        if (typeof pos !== 'number') return;
        editor.view.dispatch(editor.view.state.tr.setNodeMarkup(pos, undefined, { ...current.attrs, ...attrs }));
      };
      cb.addEventListener('change', () => {
        if (!editor.isEditable) {
          cb.checked = !cb.checked;
          return;
        }
        setAttrs({ checked: cb.checked });
      });
      due.addEventListener('mousedown', (e) => e.preventDefault());
      due.addEventListener('click', () => openDatePicker(due, current.attrs.due, (v) => setAttrs({ due: v })));

      const render = () => {
        const a = current.attrs;
        cb.checked = !!a.checked;
        li.dataset.checked = String(!!a.checked);
        if (a.due) {
          due.textContent = dueLabel(a.due);
          due.title = 'Deadline ' + a.due + ' — click to change';
          const today = new Date().toISOString().slice(0, 10);
          due.dataset.state = a.checked ? 'done' : a.due < today ? 'overdue' : a.due === today ? 'today' : 'later';
          due.classList.add('has-date');
        } else {
          due.textContent = 'Add date';
          due.title = 'Add a deadline';
          due.classList.remove('has-date');
          delete due.dataset.state;
        }
      };
      render();
      return {
        dom: li,
        contentDOM: content,
        update: (n) => {
          if (n.type !== current.type) return false;
          current = n;
          render();
          return true;
        },
      };
    };
  },
  addProseMirrorPlugins() {
    // Give every task a stable id so the Tasks view can find and tick it.
    const parent = this.parent?.() ?? [];
    return [
      ...parent,
      new Plugin({
        key: new PluginKey('taskIds'),
        appendTransaction: (trs, _old, state) => {
          if (!trs.some((t) => t.docChanged) || trs.some((t) => t.getMeta(ySyncPluginKey))) return null;
          const seen = new Set<string>();
          const tr = state.tr;
          let changed = false;
          state.doc.descendants((n, pos) => {
            if (n.type.name !== 'taskItem') return;
            const id = n.attrs.taskId;
            if (!id) {
              tr.setNodeMarkup(pos, undefined, { ...n.attrs, taskId: uid(10) });
              changed = true;
            } else if (seen.has(id)) {
              tr.setNodeMarkup(pos, undefined, { ...n.attrs, taskId: uid(10), due: null, checked: false });
              changed = true;
            } else seen.add(id);
          });
          return changed ? tr : null;
        },
      }),
    ];
  },
});

/* ----------------------------------------------------------------- image */

export const ImageX = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      blobId: {
        default: null,
        parseHTML: (el: HTMLElement) => el.getAttribute('data-blob-id'),
        renderHTML: (a: any) => (a.blobId ? { 'data-blob-id': a.blobId } : {}),
      },
    };
  },
  addNodeView() {
    return ({ node }) => {
      const wrap = document.createElement('figure');
      wrap.className = 'image-block';
      const img = document.createElement('img');
      img.alt = node.attrs.alt ?? '';
      wrap.append(img);
      const load = (n: typeof node) => {
        if (n.attrs.blobId) {
          wrap.dataset.state = 'loading';
          getBlobUrl(n.attrs.blobId)
            .then((u) => {
              if (u) {
                img.src = u;
                wrap.dataset.state = 'ok';
              } else wrap.dataset.state = 'offline';
            })
            .catch(() => (wrap.dataset.state = 'offline'));
        } else if (n.attrs.src) img.src = n.attrs.src;
      };
      load(node);
      return {
        dom: wrap,
        update: (n) => {
          if (n.type.name !== 'image') return false;
          if (n.attrs.blobId !== node.attrs.blobId || n.attrs.src !== node.attrs.src) load(n);
          node = n;
          return true;
        },
      };
    };
  },
  addProseMirrorPlugins() {
    const handleFiles = (view: any, files: File[], pos?: number) => {
      const imgs = files.filter((f) => f.type.startsWith('image/'));
      if (!imgs.length) return false;
      imgs.forEach(async (f) => {
        const blobId = await saveBlob(f);
        const node = view.state.schema.nodes.image.create({ blobId, alt: f.name });
        const at = pos ?? view.state.selection.from;
        view.dispatch(view.state.tr.insert(Math.min(at, view.state.doc.content.size), node));
      });
      return true;
    };
    return [
      new Plugin({
        key: new PluginKey('imageFiles'),
        props: {
          handlePaste: (view, e) => handleFiles(view, Array.from(e.clipboardData?.files ?? [])),
          handleDrop: (view, e) => {
            const files = Array.from((e as DragEvent).dataTransfer?.files ?? []);
            if (!files.length) return false;
            const pos = view.posAtCoords({ left: (e as DragEvent).clientX, top: (e as DragEvent).clientY })?.pos;
            return handleFiles(view, files, pos);
          },
        },
      }),
    ];
  },
});

export async function insertImageFromFile(editor: Editor, file: File) {
  const blobId = await saveBlob(file);
  editor.chain().focus().insertContent({ type: 'image', attrs: { blobId, alt: file.name } }).run();
}

/* ------------------------------------------------------------ code block */

export const CodeBlockX = CodeBlockLowlight.extend({
  addNodeView() {
    return ({ node, getPos, editor }) => {
      let current = node;
      const dom = document.createElement('div');
      dom.className = 'code-block';
      const sel = document.createElement('select');
      sel.contentEditable = 'false';
      sel.setAttribute('aria-label', 'Code language');
      for (const l of CODE_LANGUAGES) {
        const o = document.createElement('option');
        o.value = l === 'plain' ? '' : l;
        o.textContent = l;
        sel.append(o);
      }
      sel.value = node.attrs.language ?? '';
      sel.addEventListener('change', () => {
        const pos = getPos();
        if (typeof pos !== 'number') return;
        editor.view.dispatch(editor.view.state.tr.setNodeMarkup(pos, undefined, { ...current.attrs, language: sel.value || null }));
      });
      const pre = document.createElement('pre');
      const code = document.createElement('code');
      pre.append(code);
      dom.append(sel, pre);
      return {
        dom,
        contentDOM: code,
        update: (n) => {
          if (n.type !== current.type) return false;
          current = n;
          sel.value = n.attrs.language ?? '';
          return true;
        },
        ignoreMutation: (m) => m.target === sel || sel.contains(m.target as globalThis.Node),
      };
    };
  },
}).configure({ lowlight, defaultLanguage: null });

/* ----------------------------------------------------- shared extensions */

/** Schema-defining extensions (used by the editor and for Markdown/template conversion). */
export function baseExtensions(): AnyExtension[] {
  return [
    StarterKit.configure({
      undoRedo: false,
      codeBlock: false,
      heading: { levels: [1, 2, 3] },
      link: { openOnClick: false, autolink: true, HTMLAttributes: { rel: 'noopener noreferrer', target: '_blank' } },
    }),
    TaskList,
    TaskItemX.configure({ nested: true }),
    Table.configure({ resizable: false }),
    TableRow,
    TableHeader,
    TableCell,
    ImageX,
    CodeBlockX,
    PageLink,
  ];
}

/* ------------------------------------------------------------ suggestions */

export interface MenuHandlers {
  slashItems: (query: string) => SuggestItem[];
  linkItems: (query: string) => SuggestItem[];
}

export function suggestionExtensions(h: MenuHandlers): AnyExtension[] {
  const Slash = Extension.create({
    name: 'slashMenu',
    addProseMirrorPlugins() {
      return [
        Suggestion<SuggestItem>({
          editor: this.editor,
          pluginKey: new PluginKey('slash'),
          char: '/',
          startOfLine: false,
          allowSpaces: false,
          items: ({ query }) => h.slashItems(query),
          command: ({ editor, range, props }) => props.run(editor, range),
          render: makeRender('slash'),
          allow: ({ state, range }) => {
            const $from = state.doc.resolve(range.from);
            return $from.parent.type.name !== 'codeBlock';
          },
        }),
      ];
    },
  });
  const Wiki = Extension.create({
    name: 'wikiLinkMenu',
    addProseMirrorPlugins() {
      return [
        Suggestion<SuggestItem>({
          editor: this.editor,
          pluginKey: new PluginKey('wikilink'),
          char: '[[',
          allowSpaces: true,
          items: ({ query }) => h.linkItems(query),
          command: ({ editor, range, props }) => props.run(editor, range),
          render: makeRender('link'),
        }),
      ];
    },
  });
  return [Slash, Wiki];
}

export function placeholderExt() {
  return Placeholder.configure({
    placeholder: ({ node }) => (node.type.name === 'heading' ? 'Heading' : 'Write, or type / for blocks and [[ to link a page'),
    showOnlyCurrent: true,
  });
}

export type { Range };
