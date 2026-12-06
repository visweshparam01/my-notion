import { generateJSON, getSchema, type JSONContent } from '@tiptap/core';
import { prosemirrorJSONToYXmlFragment, yXmlFragmentToProsemirrorJSON } from '@tiptap/y-tiptap';
import { marked } from 'marked';
import { baseExtensions } from '../editor/extensions';
import { allPages, createPage, getPage, loadPageDoc, titleOf, type CreateOpts } from './store';
import { indexPageContent } from './indexer';

let _schema: ReturnType<typeof getSchema> | null = null;
const schema = () => (_schema ??= getSchema(baseExtensions()));

/* --------------------------------------------------------- JSON <-> Yjs */

export async function getPageJSON(pageId: string): Promise<JSONContent> {
  const doc = await loadPageDoc(pageId);
  return yXmlFragmentToProsemirrorJSON(doc.getXmlFragment('content')) as JSONContent;
}

function stripIds(n: JSONContent): JSONContent {
  const c: JSONContent = { ...n };
  if (c.type === 'taskItem' && c.attrs) c.attrs = { ...c.attrs, taskId: null };
  if (c.content) c.content = c.content.map(stripIds);
  return c;
}
function assignIds(n: JSONContent): JSONContent {
  const c: JSONContent = { ...n };
  if (c.type === 'taskItem') c.attrs = { ...(c.attrs ?? {}), taskId: c.attrs?.taskId || Math.random().toString(36).slice(2, 12) };
  if (c.content) c.content = c.content.map(assignIds);
  return c;
}

export async function setPageJSON(pageId: string, json: JSONContent) {
  const doc = await loadPageDoc(pageId);
  const frag = doc.getXmlFragment('content');
  const fixed = assignIds(json.type === 'doc' ? json : { type: 'doc', content: [json] });
  if (!fixed.content?.length) fixed.content = [{ type: 'paragraph' }];
  doc.transact(() => {
    frag.delete(0, frag.length);
    prosemirrorJSONToYXmlFragment(schema(), fixed, frag);
  });
  await indexPageContent(pageId);
}

/** Create a page whose content and properties are copied from another (templates, duplicates). */
export async function createFromPage(srcId: string, opts: CreateOpts = {}): Promise<string> {
  const src = getPage(srcId);
  if (!src) throw new Error('Template not found');
  const isDb = src.kind === 'database';
  const id = createPage({
    title: opts.title ?? src.title,
    icon: opts.icon ?? src.icon,
    kind: src.kind,
    parentId: opts.parentId ?? null,
    dbId: opts.dbId ?? null,
    isTemplate: opts.isTemplate ?? false,
    props: opts.props ?? { ...src.props },
    schema: isDb ? Object.values(src.schema) : undefined,
    views: isDb ? Object.values(src.views) : undefined,
  });
  const json = await getPageJSON(srcId);
  await setPageJSON(id, stripIds(json));
  return id;
}

/* ------------------------------------------------------- Markdown export */

const esc = (s: string) => s.replace(/([\\`*_[\]])/g, '\\$1');

function inline(nodes: JSONContent[] = [], imgPath: (blobId: string) => string): string {
  return nodes
    .map((n) => {
      if (n.type === 'hardBreak') return '  \n';
      if (n.type === 'pageLink') return `[[${titleOf(n.attrs?.id)}]]`;
      if (n.type === 'image') return `![${n.attrs?.alt ?? ''}](${n.attrs?.blobId ? imgPath(n.attrs.blobId) : n.attrs?.src ?? ''})`;
      if (n.type !== 'text') return '';
      let t = n.text ?? '';
      const marks = n.marks ?? [];
      const has = (m: string) => marks.find((x) => x.type === m);
      if (has('code')) return '`' + t + '`';
      t = esc(t);
      if (has('bold')) t = `**${t}**`;
      if (has('italic')) t = `*${t}*`;
      if (has('strike')) t = `~~${t}~~`;
      const link = has('link');
      if (link) t = `[${t}](${link.attrs?.href})`;
      return t;
    })
    .join('');
}

function block(n: JSONContent, img: (id: string) => string): string {
  const kids = n.content ?? [];
  const indent = (s: string, pad: string) => s.split('\n').map((l, i) => (i === 0 || !l ? l : pad + l)).join('\n');
  const listItemBody = (item: JSONContent, pad: string) => {
    const [first, ...rest] = item.content ?? [];
    let s = first ? (first.type === 'paragraph' ? inline(first.content, img) : block(first, img)) : '';
    for (const r of rest) s += '\n' + pad + indent(block(r, img), pad);
    return s;
  };
  switch (n.type) {
    case 'doc':
      return kids.map((k) => block(k, img)).filter((s) => s !== null).join('\n\n');
    case 'paragraph':
      return inline(kids, img);
    case 'heading':
      return '#'.repeat(n.attrs?.level ?? 1) + ' ' + inline(kids, img);
    case 'bulletList':
      return kids.map((li) => '- ' + listItemBody(li, '  ')).join('\n');
    case 'orderedList': {
      const start = n.attrs?.start ?? 1;
      return kids.map((li, i) => `${start + i}. ` + listItemBody(li, '   ')).join('\n');
    }
    case 'taskList':
      return kids
        .map((li) => {
          const due = li.attrs?.due ? ` 📅 ${li.attrs.due}` : '';
          const body = listItemBody(li, '  ');
          const [line, ...more] = body.split('\n');
          return `- [${li.attrs?.checked ? 'x' : ' '}] ${line}${due}` + (more.length ? '\n' + more.join('\n') : '');
        })
        .join('\n');
    case 'blockquote':
      return kids
        .map((k) => block(k, img))
        .join('\n\n')
        .split('\n')
        .map((l) => '> ' + l)
        .join('\n');
    case 'codeBlock':
      return '```' + (n.attrs?.language ?? '') + '\n' + kids.map((k) => k.text ?? '').join('').replace(/\n+$/, '') + '\n```';
    case 'horizontalRule':
      return '---';
    case 'image':
      return inline([n], img);
    case 'table': {
      const rows = kids.map((r) =>
        (r.content ?? []).map((c) =>
          (c.content ?? [])
            .map((p) => inline(p.content, img))
            .join('<br>')
            .replace(/\|/g, '\\|'),
        ),
      );
      if (!rows.length) return '';
      const w = Math.max(...rows.map((r) => r.length));
      const line = (r: string[]) => '| ' + Array.from({ length: w }, (_, i) => r[i] ?? '').join(' | ') + ' |';
      return [line(rows[0]), '| ' + Array(w).fill('---').join(' | ') + ' |', ...rows.slice(1).map(line)].join('\n');
    }
    default:
      return kids.length ? kids.map((k) => block(k, img)).join('\n\n') : '';
  }
}

export function jsonToMarkdown(json: JSONContent, imgPath: (blobId: string) => string = (id) => `images/${id}`): string {
  return block(json, imgPath).replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

export async function pageToMarkdown(pageId: string, imgPath?: (blobId: string) => string): Promise<string> {
  const p = getPage(pageId);
  const json = await getPageJSON(pageId);
  const body = jsonToMarkdown(json, imgPath);
  return `# ${p?.title || 'Untitled'}\n\n${body}`;
}

/* ------------------------------------------------------- Markdown import */

/**
 * Convert Markdown into editor JSON. [[Wiki links]] become page links; `resolve`
 * returns the id of the page with that title (creating it if needed).
 */
export function markdownToJSON(md: string, resolve: (title: string) => string): JSONContent {
  const withLinks = md.replace(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g, (_m, title: string) => {
    const id = resolve(title.trim());
    return `<span data-page-link data-id="${id}"></span>`;
  });
  const html = marked.parse(withLinks, { gfm: true, async: false }) as string;
  const dom = new DOMParser().parseFromString(html, 'text/html');
  dom.querySelectorAll('li').forEach((li) => {
    const box = li.querySelector(':scope > input[type=checkbox], :scope > p > input[type=checkbox]');
    if (!box) return;
    li.setAttribute('data-type', 'taskItem');
    li.setAttribute('data-checked', String((box as HTMLInputElement).checked));
    box.remove();
    const m = li.innerHTML.match(/\s*📅\s*(\d{4}-\d{2}-\d{2})/);
    if (m) {
      li.setAttribute('data-due', m[1]);
      li.innerHTML = li.innerHTML.replace(m[0], '');
    }
    li.parentElement?.setAttribute('data-type', 'taskList');
  });
  return generateJSON(dom.body.innerHTML, baseExtensions()) as JSONContent;
}

export function titleResolver(create = true, parentId: string | null = null) {
  const byTitle = new Map<string, string>();
  for (const p of allPages()) if (!p.deletedAt && !p.isTemplate) byTitle.set(p.title.toLowerCase(), p.id);
  return {
    byTitle,
    resolve(title: string) {
      const k = title.toLowerCase();
      let id = byTitle.get(k);
      if (!id && create) {
        id = createPage({ title, parentId });
        byTitle.set(k, id);
      }
      return id ?? '';
    },
  };
}

/** Import Markdown files as pages. Returns the ids created. */
export async function importMarkdownFiles(files: { name: string; text: string }[], parentId: string | null = null): Promise<string[]> {
  const r = titleResolver(true, parentId);
  const ids: string[] = [];
  const prepared = files.map((f) => {
    let text = f.text.replace(/^﻿/, '');
    // Strip YAML front matter
    text = text.replace(/^---\n[\s\S]*?\n---\n/, '');
    let title = f.name.replace(/\.(md|markdown|txt)$/i, '').split('/').pop() || 'Imported';
    const h1 = text.match(/^#\s+(.+)\n/);
    if (h1) {
      title = h1[1].trim();
      text = text.slice(h1[0].length);
    }
    return { title, text };
  });
  // Create (or reuse) pages first so links between imported files resolve.
  // Always create new pages (never overwrite an existing page with the same title).
  for (const f of prepared) {
    const id = createPage({ title: f.title, parentId });
    r.byTitle.set(f.title.toLowerCase(), id);
    ids.push(id);
  }
  for (let i = 0; i < prepared.length; i++) {
    const json = markdownToJSON(prepared[i].text, r.resolve);
    await setPageJSON(ids[i], json);
  }
  return ids;
}
