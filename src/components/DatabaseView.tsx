import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { DndContext, PointerSensor, TouchSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import {
  OPTION_COLORS,
  createPage,
  deletePropDef,
  deleteView,
  rowsOf,
  setProp,
  sortedProps,
  sortedViews,
  trashPage,
  updatePage,
  upsertPropDef,
  upsertView,
  type Page,
  type PropDef,
  type PropOption,
  type PropType,
  type ViewDef,
  type ViewType,
} from '../lib/store';
import { openPage } from '../lib/router';
import { fmtDate, todayISO, uid } from '../lib/util';
import { Icon, Menu, Popover, toast } from './ui';

const TYPE_LABEL: Record<PropType, string> = { text: 'Text', number: 'Number', select: 'Select', tags: 'Tags', date: 'Date', checkbox: 'Checkbox', url: 'Link' };
const VIEW_ICON: Record<ViewType, string> = { table: 'table', board: 'board', calendar: 'calendar' };

/* --------------------------------------------------------------- helpers */

function optionName(def: PropDef, id: string) {
  return def.options?.find((o) => o.id === id)?.name ?? '';
}
function compare(def: PropDef | undefined, a: Page, b: Page): number {
  if (!def) return (a.title || '').localeCompare(b.title || '');
  const va = a.props[def.id];
  const vb = b.props[def.id];
  if (va == null && vb == null) return 0;
  if (va == null) return 1;
  if (vb == null) return -1;
  if (def.type === 'number') return Number(va) - Number(vb);
  if (def.type === 'checkbox') return Number(!!va) - Number(!!vb);
  if (def.type === 'select') {
    const ia = def.options?.findIndex((o) => o.id === va) ?? 0;
    const ib = def.options?.findIndex((o) => o.id === vb) ?? 0;
    return ia - ib;
  }
  if (def.type === 'tags') return (va as string[]).map((i) => optionName(def, i)).join().localeCompare((vb as string[]).map((i) => optionName(def, i)).join());
  return String(va).localeCompare(String(vb));
}

function useRows(db: Page, view: ViewDef | undefined, q: string) {
  let rows = rowsOf(db.id);
  if (q.trim()) rows = rows.filter((r) => r.title.toLowerCase().includes(q.trim().toLowerCase()));
  const f = view?.filter;
  if (f && db.schema[f.prop]) {
    const def = db.schema[f.prop];
    rows = rows.filter((r) => {
      const v = r.props[def.id];
      if (def.type === 'tags') return Array.isArray(v) && v.includes(f.value);
      if (def.type === 'checkbox') return f.value === 'checked' ? !!v : !v;
      return v === f.value;
    });
  }
  if (view?.sort) {
    const def = view.sort.prop === 'title' ? undefined : db.schema[view.sort.prop];
    const dir = view.sort.dir === 'desc' ? -1 : 1;
    rows = [...rows].sort((a, b) => dir * compare(def, a, b));
  }
  return rows;
}

function newRow(db: Page, props: Record<string, any> = {}, open = false) {
  const id = createPage({ dbId: db.id, props });
  if (open) openPage(id);
  return id;
}

/* ----------------------------------------------------------- main view */

export function DatabaseView({ db }: { db: Page }) {
  const views = sortedViews(db);
  const key = 'view:' + db.id;
  const [viewId, setViewId] = useState(() => localStorage.getItem(key) || '');
  const view = views.find((v) => v.id === viewId) ?? views[0];
  const [q, setQ] = useState('');
  const rows = useRows(db, view, q);
  const [addAnchor, setAddAnchor] = useState<HTMLElement | null>(null);
  const [settingsAnchor, setSettingsAnchor] = useState<HTMLElement | null>(null);
  const select = (id: string) => {
    setViewId(id);
    localStorage.setItem(key, id);
  };
  const addView = (type: ViewType) => {
    const props = sortedProps(db);
    const v: ViewDef = {
      id: uid(6),
      name: type === 'table' ? 'Table' : type === 'board' ? 'Board' : 'Calendar',
      type,
      order: (views[views.length - 1]?.order ?? 0) + 1,
      groupBy: type === 'board' ? props.find((p) => p.type === 'select')?.id ?? null : null,
      dateProp: type === 'calendar' ? props.find((p) => p.type === 'date')?.id ?? null : null,
    };
    upsertView(db.id, v);
    select(v.id);
    setAddAnchor(null);
  };

  return (
    <section className="database" aria-label="Database">
      <div className="db-toolbar">
        <div className="view-tabs" role="tablist">
          {views.map((v) => (
            <button key={v.id} role="tab" aria-selected={v.id === view?.id} className={'view-tab' + (v.id === view?.id ? ' active' : '')} onClick={() => select(v.id)}>
              <Icon name={VIEW_ICON[v.type]} size={15} />
              {v.name}
            </button>
          ))}
          <button className="icon-btn sm" aria-label="Add view" title="Add view" onClick={(e) => setAddAnchor(e.currentTarget)}>
            <Icon name="plus" size={15} />
          </button>
        </div>
        <div className="db-actions">
          <input className="db-search" placeholder="Filter by name" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter rows by name" />
          {view && (
            <button className={'icon-btn' + (view.filter || view.sort ? ' badge' : '')} aria-label="View settings" title="View settings" onClick={(e) => setSettingsAnchor(e.currentTarget)}>
              <Icon name="filter" size={17} />
            </button>
          )}
          <button className="primary-btn sm" onClick={() => newRow(db, {}, true)}>
            New
          </button>
        </div>
      </div>
      {addAnchor && (
        <Popover anchor={addAnchor} onClose={() => setAddAnchor(null)}>
          <Menu
            items={[
              { label: 'Table', icon: 'table', onSelect: () => addView('table') },
              { label: 'Board (Kanban)', icon: 'board', onSelect: () => addView('board') },
              { label: 'Calendar', icon: 'calendar', onSelect: () => addView('calendar') },
            ]}
          />
        </Popover>
      )}
      {settingsAnchor && view && (
        <Popover anchor={settingsAnchor} onClose={() => setSettingsAnchor(null)} align="end">
          <ViewSettings db={db} view={view} onDeleted={() => setSettingsAnchor(null)} />
        </Popover>
      )}
      {!view ? (
        <p className="muted">No views. Add one with +.</p>
      ) : view.type === 'table' ? (
        <TableView db={db} view={view} rows={rows} />
      ) : view.type === 'board' ? (
        <BoardView db={db} view={view} rows={rows} />
      ) : (
        <CalendarView db={db} view={view} rows={rows} />
      )}
    </section>
  );
}

function ViewSettings({ db, view, onDeleted }: { db: Page; view: ViewDef; onDeleted: () => void }) {
  const props = sortedProps(db);
  const set = (patch: Partial<ViewDef>) => upsertView(db.id, { ...view, ...patch });
  const filterDef = view.filter ? db.schema[view.filter.prop] : undefined;
  const filterable = props.filter((p) => p.type === 'select' || p.type === 'tags' || p.type === 'checkbox');
  return (
    <div className="view-settings">
      <label>
        <span>View name</span>
        <input className="field" defaultValue={view.name} onBlur={(e) => set({ name: e.target.value || view.name })} />
      </label>
      {view.type === 'board' && (
        <label>
          <span>Columns from</span>
          <select className="field" value={view.groupBy ?? ''} onChange={(e) => set({ groupBy: e.target.value || null })}>
            <option value="">Choose a select property</option>
            {props.filter((p) => p.type === 'select').map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
        </label>
      )}
      {view.type === 'calendar' && (
        <label>
          <span>Place rows by</span>
          <select className="field" value={view.dateProp ?? ''} onChange={(e) => set({ dateProp: e.target.value || null })}>
            <option value="">Choose a date property</option>
            {props.filter((p) => p.type === 'date').map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
        </label>
      )}
      <label>
        <span>Sort by</span>
        <div className="field-row">
          <select className="field" value={view.sort?.prop ?? ''} onChange={(e) => set({ sort: e.target.value ? { prop: e.target.value, dir: view.sort?.dir ?? 'asc' } : null })}>
            <option value="">Manual order</option>
            <option value="title">Name</option>
            {props.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
          {view.sort && (
            <select className="field" value={view.sort.dir} onChange={(e) => set({ sort: { ...view.sort!, dir: e.target.value as 'asc' | 'desc' } })}>
              <option value="asc">Ascending</option>
              <option value="desc">Descending</option>
            </select>
          )}
        </div>
      </label>
      <label>
        <span>Show only</span>
        <div className="field-row">
          <select className="field" value={view.filter?.prop ?? ''} onChange={(e) => set({ filter: e.target.value ? { prop: e.target.value, value: '' } : null })}>
            <option value="">Everything</option>
            {filterable.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
          {filterDef && (
            <select className="field" value={view.filter!.value} onChange={(e) => set({ filter: { ...view.filter!, value: e.target.value } })}>
              <option value="">Choose…</option>
              {filterDef.type === 'checkbox' ? (
                <>
                  <option value="checked">Checked</option>
                  <option value="unchecked">Not checked</option>
                </>
              ) : (
                filterDef.options?.map((o) => (
                  <option key={o.id} value={o.id}>{o.name}</option>
                ))
              )}
            </select>
          )}
        </div>
      </label>
      <button
        className="text-btn danger"
        onClick={() => {
          if (sortedViews(db).length <= 1) return toast('A database needs at least one view.', 'error');
          deleteView(db.id, view.id);
          onDeleted();
        }}
      >
        Delete this view
      </button>
    </div>
  );
}

/* ------------------------------------------------------------ table */

function TableView({ db, view, rows }: { db: Page; view: ViewDef; rows: Page[] }) {
  const props = sortedProps(db);
  const [headAnchor, setHeadAnchor] = useState<{ el: HTMLElement; def: PropDef } | null>(null);
  const [newPropAnchor, setNewPropAnchor] = useState<HTMLElement | null>(null);
  return (
    <div className="db-table-wrap">
      <table className="db-table">
        <thead>
          <tr>
            <th className="col-title">Name</th>
            {props.map((p) => (
              <th key={p.id}>
                <button className="th-btn" onClick={(e) => setHeadAnchor({ el: e.currentTarget, def: p })}>
                  <span className="type-glyph">{TYPE_GLYPH[p.type]}</span>
                  {p.name}
                </button>
              </th>
            ))}
            <th className="col-add">
              <button className="icon-btn sm" aria-label="Add property" title="Add property" onClick={(e) => setNewPropAnchor(e.currentTarget)}>
                <Icon name="plus" size={15} />
              </button>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td className="col-title">
                <TitleCell row={r} />
              </td>
              {props.map((p) => (
                <td key={p.id}>
                  <PropValue db={db} def={p} row={r} compact />
                </td>
              ))}
              <td className="col-add">
                <button className="icon-btn sm row-del" aria-label="Move row to trash" title="Move row to trash" onClick={() => trashPage(r.id)}>
                  <Icon name="trash" size={14} />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <button className="add-row" onClick={() => newRow(db, view.filter && view.filter.value && db.schema[view.filter.prop]?.type !== 'checkbox' ? { [view.filter.prop]: db.schema[view.filter.prop].type === 'tags' ? [view.filter.value] : view.filter.value } : {})}>
        <Icon name="plus" size={15} /> New row
      </button>
      {headAnchor && (
        <Popover anchor={headAnchor.el} onClose={() => setHeadAnchor(null)}>
          <PropertyEditor db={db} def={headAnchor.def} onClose={() => setHeadAnchor(null)} />
        </Popover>
      )}
      {newPropAnchor && (
        <Popover anchor={newPropAnchor} onClose={() => setNewPropAnchor(null)} align="end">
          <NewProperty db={db} onDone={() => setNewPropAnchor(null)} />
        </Popover>
      )}
    </div>
  );
}

const TYPE_GLYPH: Record<PropType, string> = { text: '≡', number: '#', select: '◉', tags: '⌗', date: '▦', checkbox: '☑', url: '↗' };

function TitleCell({ row }: { row: Page }) {
  const [v, setV] = useState(row.title);
  useEffect(() => setV(row.title), [row.title]);
  return (
    <div className="title-cell">
      <input
        value={v}
        placeholder="Untitled"
        aria-label="Row name"
        onChange={(e) => setV(e.target.value)}
        onBlur={() => v !== row.title && updatePage(row.id, { title: v })}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      />
      <button className="open-btn" onClick={() => openPage(row.id)} aria-label={'Open ' + (row.title || 'row')}>
        Open
      </button>
    </div>
  );
}

function NewProperty({ db, onDone }: { db: Page; onDone: () => void }) {
  const [name, setName] = useState('');
  const [type, setType] = useState<PropType>('text');
  return (
    <form
      className="view-settings"
      onSubmit={(e) => {
        e.preventDefault();
        const max = Math.max(0, ...sortedProps(db).map((p) => p.order));
        upsertPropDef(db.id, { id: uid(6), name: name.trim() || TYPE_LABEL[type], type, options: type === 'select' || type === 'tags' ? [] : undefined, order: max + 1 });
        onDone();
      }}
    >
      <label>
        <span>Property name</span>
        <input className="field" autoFocus value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label>
        <span>Type</span>
        <select className="field" value={type} onChange={(e) => setType(e.target.value as PropType)}>
          {(Object.keys(TYPE_LABEL) as PropType[]).map((t) => (
            <option key={t} value={t}>{TYPE_LABEL[t]}</option>
          ))}
        </select>
      </label>
      <button className="primary-btn" type="submit">
        Add property
      </button>
    </form>
  );
}

function PropertyEditor({ db, def, onClose }: { db: Page; def: PropDef; onClose: () => void }) {
  const save = (patch: Partial<PropDef>) => upsertPropDef(db.id, { ...def, ...patch });
  return (
    <div className="view-settings">
      <label>
        <span>Name</span>
        <input className="field" defaultValue={def.name} onBlur={(e) => e.target.value.trim() && save({ name: e.target.value.trim() })} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
      </label>
      <label>
        <span>Type</span>
        <select className="field" value={def.type} onChange={(e) => save({ type: e.target.value as PropType, options: def.options ?? [] })}>
          {(Object.keys(TYPE_LABEL) as PropType[]).map((t) => (
            <option key={t} value={t}>{TYPE_LABEL[t]}</option>
          ))}
        </select>
      </label>
      {(def.type === 'select' || def.type === 'tags') && <OptionsEditor def={def} save={save} />}
      <button
        className="text-btn danger"
        onClick={() => {
          if (confirm(`Delete the “${def.name}” property from every row?`)) {
            deletePropDef(db.id, def.id);
            onClose();
          }
        }}
      >
        Delete property
      </button>
    </div>
  );
}

function OptionsEditor({ def, save }: { def: PropDef; save: (p: Partial<PropDef>) => void }) {
  const opts = def.options ?? [];
  const update = (id: string, patch: Partial<PropOption>) => save({ options: opts.map((o) => (o.id === id ? { ...o, ...patch } : o)) });
  return (
    <div className="options-editor">
      <span className="label">Options</span>
      {opts.map((o) => (
        <div key={o.id} className="option-row">
          <button
            className={'color-dot c-' + o.color}
            aria-label="Change colour"
            title="Change colour"
            onClick={() => update(o.id, { color: OPTION_COLORS[(OPTION_COLORS.indexOf(o.color) + 1) % OPTION_COLORS.length] })}
          />
          <input className="field" defaultValue={o.name} onBlur={(e) => e.target.value.trim() && update(o.id, { name: e.target.value.trim() })} />
          <button className="icon-btn sm" aria-label={'Delete option ' + o.name} onClick={() => save({ options: opts.filter((x) => x.id !== o.id) })}>
            <Icon name="close" size={14} />
          </button>
        </div>
      ))}
      {!opts.length && <p className="muted small">Options are created when you type a new one into a cell.</p>}
    </div>
  );
}

/* ------------------------------------------------- property cell editor */

export function Chip({ opt, onRemove }: { opt: PropOption; onRemove?: () => void }) {
  return (
    <span className={'chip c-' + opt.color}>
      {opt.name}
      {onRemove && (
        <button aria-label={'Remove ' + opt.name} onClick={(e) => (e.stopPropagation(), onRemove())}>
          ×
        </button>
      )}
    </span>
  );
}

export function PropValue({ db, def, row, compact }: { db: Page; def: PropDef; row: Page; compact?: boolean }) {
  const v = row.props[def.id];
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const set = (val: any) => setProp(row.id, def.id, val);
  switch (def.type) {
    case 'checkbox':
      return <input type="checkbox" className="prop-check" checked={!!v} onChange={(e) => set(e.target.checked || null)} aria-label={def.name} />;
    case 'date':
      return <input type="date" className="prop-input" value={v ?? ''} onChange={(e) => set(e.target.value || null)} aria-label={def.name} />;
    case 'number':
      return <CommitInput type="number" value={v ?? ''} onCommit={(x) => set(x === '' ? null : Number(x))} label={def.name} />;
    case 'url':
      return (
        <div className="url-cell">
          <CommitInput value={v ?? ''} onCommit={(x) => set(x || null)} label={def.name} placeholder={compact ? '' : 'https://'} />
          {v && (
            <a href={/^https?:/.test(v) ? v : 'https://' + v} target="_blank" rel="noreferrer" aria-label="Open link">
              <Icon name="arrowRight" size={14} />
            </a>
          )}
        </div>
      );
    case 'select':
    case 'tags': {
      const ids: string[] = def.type === 'tags' ? (Array.isArray(v) ? v : []) : v ? [v] : [];
      const chosen = ids.map((id) => def.options?.find((o) => o.id === id)).filter(Boolean) as PropOption[];
      return (
        <>
          <button className="chips-cell" onClick={(e) => setAnchor(e.currentTarget)} aria-label={'Edit ' + def.name}>
            {chosen.length ? chosen.map((o) => <Chip key={o.id} opt={o} />) : <span className="placeholder">{compact ? '' : 'Empty'}</span>}
          </button>
          {anchor && (
            <Popover anchor={anchor} onClose={() => setAnchor(null)}>
              <OptionPicker db={db} def={def} selected={ids} onChange={(next) => set(def.type === 'tags' ? (next.length ? next : null) : next[0] ?? null)} single={def.type === 'select'} onDone={() => setAnchor(null)} />
            </Popover>
          )}
        </>
      );
    }
    default:
      return <CommitInput value={v ?? ''} onCommit={(x) => set(x || null)} label={def.name} placeholder={compact ? '' : 'Empty'} />;
  }
}

function CommitInput({ value, onCommit, type = 'text', label, placeholder }: { value: string | number; onCommit: (v: string) => void; type?: string; label: string; placeholder?: string }) {
  const [v, setV] = useState(String(value));
  useEffect(() => setV(String(value)), [value]);
  return (
    <input
      className="prop-input"
      type={type}
      value={v}
      placeholder={placeholder}
      aria-label={label}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => v !== String(value) && onCommit(v)}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
    />
  );
}

function OptionPicker({ db, def, selected, onChange, single, onDone }: { db: Page; def: PropDef; selected: string[]; onChange: (ids: string[]) => void; single: boolean; onDone: () => void }) {
  const [q, setQ] = useState('');
  const opts = def.options ?? [];
  const list = opts.filter((o) => o.name.toLowerCase().includes(q.toLowerCase()));
  const exact = opts.find((o) => o.name.toLowerCase() === q.trim().toLowerCase());
  const toggle = (id: string) => {
    if (single) {
      onChange(selected[0] === id ? [] : [id]);
      onDone();
    } else onChange(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);
  };
  const create = () => {
    const name = q.trim();
    if (!name) return;
    const o: PropOption = { id: uid(6), name, color: OPTION_COLORS[opts.length % OPTION_COLORS.length] };
    upsertPropDef(db.id, { ...def, options: [...opts, o] });
    setQ('');
    toggle(o.id);
  };
  return (
    <div className="option-picker">
      <input
        className="field"
        autoFocus
        placeholder={single ? 'Find or create an option' : 'Find or create a tag'}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            if (exact) toggle(exact.id);
            else if (list.length === 1 && q) toggle(list[0].id);
            else create();
          }
        }}
      />
      <div className="option-list">
        {list.map((o) => (
          <button key={o.id} className={'option-item' + (selected.includes(o.id) ? ' on' : '')} onClick={() => toggle(o.id)}>
            <Chip opt={o} />
            {selected.includes(o.id) && <Icon name="check" size={15} />}
          </button>
        ))}
        {q.trim() && !exact && (
          <button className="option-item create" onClick={create}>
            Create <Chip opt={{ id: 'new', name: q.trim(), color: OPTION_COLORS[opts.length % OPTION_COLORS.length] }} />
          </button>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------ board */

function useDnd() {
  return useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 6 } }));
}

function DraggableCard({ id, children }: { id: string; children: ReactNode }) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id });
  const style = transform ? { transform: `translate(${transform.x}px, ${transform.y}px)`, zIndex: 20 } : undefined;
  return (
    <div ref={setNodeRef} style={style} className={'drag-item' + (isDragging ? ' dragging' : '')} {...listeners} {...attributes}>
      {children}
    </div>
  );
}
function DropZone({ id, className, children }: { id: string; className: string; children: ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id });
  return (
    <div ref={setNodeRef} className={className + (isOver ? ' over' : '')}>
      {children}
    </div>
  );
}

function CardMeta({ db, row, skip }: { db: Page; row: Page; skip?: string | null }) {
  const bits: ReactNode[] = [];
  for (const def of sortedProps(db)) {
    if (def.id === skip) continue;
    const v = row.props[def.id];
    if (v == null || v === '' || (Array.isArray(v) && !v.length)) continue;
    if (def.type === 'tags' || def.type === 'select') {
      const ids: string[] = Array.isArray(v) ? v : [v];
      ids.forEach((id) => {
        const o = def.options?.find((x) => x.id === id);
        if (o) bits.push(<Chip key={def.id + id} opt={o} />);
      });
    } else if (def.type === 'date') {
      const overdue = v < todayISO();
      bits.push(
        <span key={def.id} className={'meta-date' + (overdue ? ' overdue' : '')}>
          {fmtDate(v)}
        </span>,
      );
    } else if (def.type === 'checkbox') bits.push(<span key={def.id} className="meta-text">✓ {def.name}</span>);
    else if (def.type !== 'url') bits.push(<span key={def.id} className="meta-text">{String(v)}</span>);
  }
  return bits.length ? <div className="card-meta">{bits}</div> : null;
}

function BoardView({ db, view, rows }: { db: Page; view: ViewDef; rows: Page[] }) {
  const sensors = useDnd();
  const def = view.groupBy ? db.schema[view.groupBy] : undefined;
  if (!def || def.type !== 'select') {
    const selects = sortedProps(db).filter((p) => p.type === 'select');
    return (
      <div className="db-empty">
        <p>A board groups rows into columns by a select property, such as Status.</p>
        {selects.length ? (
          <div className="chip-row">
            {selects.map((p) => (
              <button key={p.id} className="chip-btn" onClick={() => upsertView(db.id, { ...view, groupBy: p.id })}>
                Group by {p.name}
              </button>
            ))}
          </div>
        ) : (
          <button
            className="primary-btn"
            onClick={() => {
              const id = uid(6);
              upsertPropDef(db.id, {
                id,
                name: 'Status',
                type: 'select',
                order: 0,
                options: [
                  { id: uid(6), name: 'To do', color: 'grey' },
                  { id: uid(6), name: 'Doing', color: 'blue' },
                  { id: uid(6), name: 'Done', color: 'green' },
                ],
              });
              upsertView(db.id, { ...view, groupBy: id });
            }}
          >
            Add a Status property
          </button>
        )}
      </div>
    );
  }
  const cols = [{ id: '__none', name: 'No ' + def.name, color: 'grey' } as PropOption, ...(def.options ?? [])];
  const onEnd = (e: DragEndEvent) => {
    if (!e.over) return;
    const target = String(e.over.id);
    setProp(String(e.active.id), def.id, target === '__none' ? null : target);
  };
  return (
    <DndContext sensors={sensors} onDragEnd={onEnd}>
      <div className="board">
        {cols.map((c) => {
          const items = rows.filter((r) => (c.id === '__none' ? !r.props[def.id] || !def.options?.some((o) => o.id === r.props[def.id]) : r.props[def.id] === c.id));
          if (c.id === '__none' && !items.length) return null;
          return (
            <DropZone key={c.id} id={c.id} className="board-col">
              <header>
                {c.id === '__none' ? <span className="muted">{c.name}</span> : <Chip opt={c} />}
                <span className="count">{items.length}</span>
              </header>
              {items.map((r) => (
                <DraggableCard key={r.id} id={r.id}>
                  <button className="card" onClick={() => openPage(r.id)}>
                    <span className="card-title">
                      {r.icon && <span>{r.icon} </span>}
                      {r.title || 'Untitled'}
                    </span>
                    <CardMeta db={db} row={r} skip={def.id} />
                  </button>
                </DraggableCard>
              ))}
              <button className="add-card" onClick={() => newRow(db, c.id === '__none' ? {} : { [def.id]: c.id }, true)}>
                <Icon name="plus" size={14} /> New
              </button>
            </DropZone>
          );
        })}
      </div>
    </DndContext>
  );
}

/* --------------------------------------------------------- calendar */

function CalendarView({ db, view, rows }: { db: Page; view: ViewDef; rows: Page[] }) {
  const sensors = useDnd();
  const [month, setMonth] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  const def = view.dateProp ? db.schema[view.dateProp] : undefined;
  const days = useMemo(() => {
    const start = new Date(month);
    const shift = (start.getDay() + 6) % 7; // weeks start on Monday
    start.setDate(1 - shift);
    return Array.from({ length: 42 }, (_, i) => {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      return d;
    });
  }, [month]);
  if (!def || def.type !== 'date') {
    const dates = sortedProps(db).filter((p) => p.type === 'date');
    return (
      <div className="db-empty">
        <p>A calendar places rows on the date stored in a date property.</p>
        {dates.length ? (
          <div className="chip-row">
            {dates.map((p) => (
              <button key={p.id} className="chip-btn" onClick={() => upsertView(db.id, { ...view, dateProp: p.id })}>
                Use {p.name}
              </button>
            ))}
          </div>
        ) : (
          <button
            className="primary-btn"
            onClick={() => {
              const id = uid(6);
              upsertPropDef(db.id, { id, name: 'Date', type: 'date', order: 0 });
              upsertView(db.id, { ...view, dateProp: id });
            }}
          >
            Add a Date property
          </button>
        )}
      </div>
    );
  }
  const byDay = new Map<string, Page[]>();
  let undated = 0;
  for (const r of rows) {
    const v = r.props[def.id];
    if (!v) {
      undated++;
      continue;
    }
    byDay.set(v, [...(byDay.get(v) ?? []), r]);
  }
  const today = todayISO();
  const onEnd = (e: DragEndEvent) => e.over && setProp(String(e.active.id), def.id, String(e.over.id));
  return (
    <DndContext sensors={sensors} onDragEnd={onEnd}>
      <div className="calendar">
        <header className="cal-head">
          <button className="icon-btn" aria-label="Previous month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}>
            <Icon name="arrowLeft" />
          </button>
          <h3>{month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</h3>
          <button className="icon-btn" aria-label="Next month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}>
            <Icon name="arrowRight" />
          </button>
          <button className="ghost-btn" onClick={() => setMonth(new Date(new Date().getFullYear(), new Date().getMonth(), 1))}>
            Today
          </button>
          {undated > 0 && <span className="muted small">{undated} without a date</span>}
        </header>
        <div className="cal-grid">
          {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => (
            <div key={d} className="cal-dow">{d}</div>
          ))}
          {days.map((d) => {
            const iso = todayISO(d);
            const items = byDay.get(iso) ?? [];
            return (
              <DropZone key={iso} id={iso} className={'cal-day' + (d.getMonth() !== month.getMonth() ? ' other' : '') + (iso === today ? ' today' : '')}>
                <div className="cal-day-head">
                  <span>{d.getDate()}</span>
                  <button className="icon-btn xs" aria-label={'Add on ' + iso} onClick={() => newRow(db, { [def.id]: iso }, true)}>
                    <Icon name="plus" size={13} />
                  </button>
                </div>
                {items.map((r) => (
                  <DraggableCard key={r.id} id={r.id}>
                    <button className="cal-item" onClick={() => openPage(r.id)}>
                      {r.icon} {r.title || 'Untitled'}
                    </button>
                  </DraggableCard>
                ))}
              </DropZone>
            );
          })}
        </div>
      </div>
    </DndContext>
  );
}
