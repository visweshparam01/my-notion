import { useEffect, useState } from 'react';
import { allTasks, onIndexChange, setTaskChecked, type TaskRow } from '../lib/indexer';
import { getPage, livePages, rowsOf, setProp, sortedProps, useStoreVersion } from '../lib/store';
import { fmtDate, todayISO } from '../lib/util';
import { openPage } from '../lib/router';
import { PageIcon } from './ui';

interface T { key: string; text: string; due: string | null; done: boolean; pageId: string; toggle: () => void; source: string }

/** Every to-do from every page, plus database rows that have a deadline. */
export function TasksView() {
  useStoreVersion();
  const [tasks, setTasks] = useState<TaskRow[]>([]);
  const [showDone, setShowDone] = useState(false);
  useEffect(() => {
    const load = () => allTasks().then(setTasks);
    load();
    return onIndexChange(load);
  }, []);

  const items: T[] = [];
  for (const t of tasks) {
    const p = getPage(t.page_id);
    if (!p || p.deletedAt || p.isTemplate) continue;
    items.push({
      key: t.task_id,
      text: t.text || 'Untitled task',
      due: t.due,
      done: !!t.checked,
      pageId: t.page_id,
      source: p.title || 'Untitled',
      toggle: () => setTaskChecked(t.page_id, t.task_id, !t.checked),
    });
  }
  // Database rows: a row with a date property counts as a task; "done" from a checkbox or a Done/Finished option.
  for (const db of livePages().filter((p) => p.kind === 'database' && !p.isTemplate)) {
    const props = sortedProps(db);
    const date = props.find((p) => p.type === 'date' && /due|deadline/i.test(p.name));
    if (!date) continue;
    const check = props.find((p) => p.type === 'checkbox');
    const status = props.find((p) => p.type === 'select' && p.options?.some((o) => /^(done|finished|complete)/i.test(o.name)));
    const doneOpt = status?.options?.find((o) => /^(done|finished|complete)/i.test(o.name));
    for (const r of rowsOf(db.id)) {
      if (!r.props[date.id]) continue;
      const done = check ? !!r.props[check.id] : status ? r.props[status.id] === doneOpt?.id : false;
      items.push({
        key: r.id,
        text: r.title || 'Untitled',
        due: r.props[date.id],
        done,
        pageId: r.id,
        source: db.title || 'Untitled database',
        toggle: () => {
          if (check) setProp(r.id, check.id, done ? null : true);
          else if (status && doneOpt) setProp(r.id, status.id, done ? null : doneOpt.id);
        },
      });
    }
  }

  const today = todayISO();
  const week = todayISO(new Date(Date.now() + 7 * 86400000));
  const open = items.filter((t) => !t.done).sort((a, b) => (a.due ?? '9999').localeCompare(b.due ?? '9999'));
  const groups: [string, T[]][] = [
    ['Overdue', open.filter((t) => t.due && t.due < today)],
    ['Today', open.filter((t) => t.due === today)],
    ['Next 7 days', open.filter((t) => t.due && t.due > today && t.due <= week)],
    ['Later', open.filter((t) => t.due && t.due > week)],
    ['No deadline', open.filter((t) => !t.due)],
  ];
  const done = items.filter((t) => t.done);

  return (
    <div className="list-page">
      <header className="list-head">
        <h1>Tasks</h1>
        <p className="muted">
          Every to-do from your pages, plus database rows with a Due or Deadline date. Add a deadline with the date button next to any to-do.
        </p>
      </header>
      {!items.length && <p className="empty-note">No tasks yet. Type /to-do in any page to add a checklist.</p>}
      {groups.map(([name, list]) =>
        list.length ? (
          <section key={name} className={'task-group' + (name === 'Overdue' ? ' overdue' : '')}>
            <h2>
              {name} <span className="count">{list.length}</span>
            </h2>
            <ul>{list.map((t) => <TaskLine key={t.key} t={t} />)}</ul>
          </section>
        ) : null,
      )}
      {done.length > 0 && (
        <section className="task-group">
          <button className="text-btn" onClick={() => setShowDone(!showDone)}>
            {showDone ? 'Hide' : 'Show'} {done.length} completed
          </button>
          {showDone && <ul>{done.map((t) => <TaskLine key={t.key} t={t} />)}</ul>}
        </section>
      )}
    </div>
  );
}

function TaskLine({ t }: { t: T }) {
  const p = getPage(t.pageId);
  const today = todayISO();
  return (
    <li className={'task-line' + (t.done ? ' done' : '')}>
      <input type="checkbox" checked={t.done} onChange={t.toggle} aria-label={'Done: ' + t.text} />
      <span className="task-text">{t.text}</span>
      {t.due && <span className={'due-chip has-date'} data-state={t.done ? 'done' : t.due < today ? 'overdue' : t.due === today ? 'today' : 'later'}>{fmtDate(t.due)}</span>}
      <a className="task-source" href={'#/p/' + t.pageId} onClick={(e) => (e.preventDefault(), openPage(t.pageId))}>
        <PageIcon icon={p?.icon ?? ''} kind={p?.kind ?? 'page'} /> {t.source}
      </a>
    </li>
  );
}
