import { createPage, allPages, type PropDef, type ViewDef, type Page } from './store';
import { createFromPage, markdownToJSON, setPageJSON, titleResolver } from './content';
import { todayISO, uid } from './util';

export interface BuiltinTemplate {
  id: string;
  name: string;
  icon: string;
  description: string;
  kind: 'page' | 'database';
  title?: () => string;
  markdown: string;
  schema?: () => PropDef[];
  views?: (schema: PropDef[]) => ViewDef[];
}

const opt = (name: string, color: string) => ({ id: uid(6), name, color });

export const BUILTIN_TEMPLATES: BuiltinTemplate[] = [
  {
    id: 'insight',
    name: 'Insight',
    icon: '💡',
    description: 'Capture one idea, why it matters and what it connects to.',
    kind: 'page',
    markdown: `## The idea\n\n\n## Where it came from\n\n\n## Why it matters\n\n\n## Connects to\n\n- \n\n## Try next\n\n- [ ] `,
  },
  {
    id: 'daily',
    name: 'Daily note',
    icon: '📓',
    description: 'A page for today: plan, log and what you learned.',
    kind: 'page',
    title: () => todayISO(),
    markdown: `## Plan\n\n- [ ] \n\n## Log\n\n\n## Learned today\n\n- `,
  },
  {
    id: 'meeting',
    name: 'Meeting notes',
    icon: '🗓️',
    description: 'Attendees, agenda, decisions and follow-ups.',
    kind: 'page',
    markdown: `**Date:** ${''}\n\n**Attendees:** \n\n## Agenda\n\n1. \n\n## Notes\n\n\n## Decisions\n\n- \n\n## Follow-ups\n\n- [ ] `,
  },
  {
    id: 'book',
    name: 'Book or course notes',
    icon: '📚',
    description: 'Key ideas, quotes and how you will use them.',
    kind: 'page',
    markdown: `**Author:** \n\n## Summary in three sentences\n\n\n## Key ideas\n\n- \n\n## Quotes\n\n> \n\n## How I will use this\n\n- [ ] `,
  },
  {
    id: 'project',
    name: 'Project',
    icon: '🎯',
    description: 'Goal, milestones with deadlines and open questions.',
    kind: 'page',
    markdown: `## Goal\n\n\n## Milestones\n\n- [ ] \n\n## Resources\n\n- \n\n## Open questions\n\n- `,
  },
  {
    id: 'insights-db',
    name: 'Insights library',
    icon: '🧠',
    description: 'A database of learnings with tags, type, source and date.',
    kind: 'database',
    markdown: 'Every row is one insight. Open a row to write it out and link it to other thoughts with [[.',
    schema: () => [
      { id: uid(6), name: 'Tags', type: 'tags', options: [opt('Productivity', 'blue'), opt('Health', 'green'), opt('Money', 'amber'), opt('Mindset', 'violet')], order: 1 },
      { id: uid(6), name: 'Type', type: 'select', options: [opt('Idea', 'blue'), opt('Lesson', 'green'), opt('Quote', 'violet'), opt('Question', 'amber')], order: 2 },
      { id: uid(6), name: 'Source', type: 'text', order: 3 },
      { id: uid(6), name: 'Captured', type: 'date', order: 4 },
    ],
    views: (s) => [
      { id: uid(6), name: 'All insights', type: 'table', order: 1, sort: { prop: s[3].id, dir: 'desc' } },
      { id: uid(6), name: 'By type', type: 'board', order: 2, groupBy: s[1].id },
      { id: uid(6), name: 'Calendar', type: 'calendar', order: 3, dateProp: s[3].id },
    ],
  },
  {
    id: 'tasks-db',
    name: 'Task tracker',
    icon: '✅',
    description: 'Tasks with status, priority and deadlines on a board and calendar.',
    kind: 'database',
    markdown: '',
    schema: () => [
      { id: uid(6), name: 'Status', type: 'select', options: [opt('To do', 'grey'), opt('Doing', 'blue'), opt('Done', 'green')], order: 1 },
      { id: uid(6), name: 'Deadline', type: 'date', order: 2 },
      { id: uid(6), name: 'Priority', type: 'select', options: [opt('High', 'red'), opt('Medium', 'amber'), opt('Low', 'grey')], order: 3 },
      { id: uid(6), name: 'Tags', type: 'tags', options: [], order: 4 },
    ],
    views: (s) => [
      { id: uid(6), name: 'Board', type: 'board', order: 1, groupBy: s[0].id },
      { id: uid(6), name: 'Table', type: 'table', order: 2, sort: { prop: s[1].id, dir: 'asc' } },
      { id: uid(6), name: 'Deadlines', type: 'calendar', order: 3, dateProp: s[1].id },
    ],
  },
  {
    id: 'reading-db',
    name: 'Reading list',
    icon: '🔖',
    description: 'Books, articles and videos to get through.',
    kind: 'database',
    markdown: '',
    schema: () => [
      { id: uid(6), name: 'Status', type: 'select', options: [opt('Want to read', 'grey'), opt('Reading', 'blue'), opt('Finished', 'green')], order: 1 },
      { id: uid(6), name: 'Format', type: 'select', options: [opt('Book', 'violet'), opt('Article', 'teal'), opt('Video', 'pink'), opt('Podcast', 'amber')], order: 2 },
      { id: uid(6), name: 'Link', type: 'url', order: 3 },
      { id: uid(6), name: 'Rating', type: 'number', order: 4 },
      { id: uid(6), name: 'Tags', type: 'tags', options: [], order: 5 },
    ],
    views: (s) => [
      { id: uid(6), name: 'Board', type: 'board', order: 1, groupBy: s[0].id },
      { id: uid(6), name: 'Table', type: 'table', order: 2 },
    ],
  },
];

export async function createFromBuiltin(t: BuiltinTemplate, parentId: string | null): Promise<string> {
  const schema = t.schema?.();
  const id = createPage({
    title: t.title?.() ?? (t.kind === 'database' ? t.name : ''),
    icon: t.icon,
    kind: t.kind,
    parentId,
    schema,
    views: schema && t.views ? t.views(schema) : undefined,
  });
  if (t.markdown) await setPageJSON(id, markdownToJSON(t.markdown, titleResolver(true).resolve));
  return id;
}

export const userTemplates = (): Page[] => allPages().filter((p) => p.isTemplate && !p.deletedAt && !p.dbId);

export async function createFromUserTemplate(templateId: string, parentId: string | null) {
  return createFromPage(templateId, { parentId, isTemplate: false });
}

export async function saveAsTemplate(pageId: string) {
  return createFromPage(pageId, { parentId: null, isTemplate: true });
}

export function hasAnyPages() {
  return allPages().some((p) => !p.deletedAt);
}
