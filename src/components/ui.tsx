import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/* ---------------------------------------------------------------- icons */

const paths: Record<string, ReactNode> = {
  search: <><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  page: <><path d="M6 3.5h8l4 4v13H6z" /><path d="M14 3.5v4h4" /></>,
  database: <><rect x="3.5" y="4.5" width="17" height="15" rx="1.5" /><path d="M3.5 9.5h17M9.5 9.5v10" /></>,
  graph: <><circle cx="6" cy="7" r="2.2" /><circle cx="17.5" cy="5.5" r="1.8" /><circle cx="12" cy="17" r="2.8" /><circle cx="19" cy="16" r="1.5" /><path d="m8 8 2.8 6.6M16.2 6.6 13.3 14.5M7.9 6.6l7.8-.9M14.8 16.8l2.7-.6" /></>,
  check: <><rect x="3.5" y="3.5" width="17" height="17" rx="3" /><path d="m8 12.5 3 3 5.5-6.5" /></>,
  trash: <><path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13" /></>,
  settings: <><circle cx="12" cy="12" r="3" /><path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M5.5 18.5l1.7-1.7M16.8 7.2l1.7-1.7" /></>,
  mic: <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" /></>,
  chevron: <path d="m9 6 6 6-6 6" />,
  more: <><circle cx="5.5" cy="12" r="1.2" /><circle cx="12" cy="12" r="1.2" /><circle cx="18.5" cy="12" r="1.2" /></>,
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" /></>,
  moon: <path d="M19.5 14.5A7.5 7.5 0 0 1 9.5 4.5a7.5 7.5 0 1 0 10 10z" />,
  cloud: <path d="M7 18.5h10.5a4 4 0 0 0 .4-8 6 6 0 0 0-11.6 1.6A3.3 3.3 0 0 0 7 18.5z" />,
  template: <><rect x="3.5" y="3.5" width="17" height="17" rx="2" /><path d="M3.5 9h17M9 9v11.5" /></>,
  close: <path d="M6 6l12 12M18 6 6 18" />,
  table: <><rect x="3.5" y="4.5" width="17" height="15" rx="1.5" /><path d="M3.5 9.5h17M3.5 14.5h17M9.5 4.5v15" /></>,
  board: <><rect x="3.5" y="4.5" width="5" height="15" rx="1" /><rect x="10" y="4.5" width="5" height="10" rx="1" /><rect x="16.5" y="4.5" width="4" height="7" rx="1" /></>,
  calendar: <><rect x="3.5" y="5" width="17" height="15.5" rx="2" /><path d="M3.5 10h17M8 3v4M16 3v4" /></>,
  image: <><rect x="3.5" y="4.5" width="17" height="15" rx="2" /><circle cx="9" cy="10" r="1.8" /><path d="m4 18 5.5-5 4 3.5 3-2.5 3.5 3" /></>,
  link: <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />,
  download: <path d="M12 4v11M7 10.5l5 5 5-5M5 19.5h14" />,
  upload: <path d="M12 16V5M7 9.5l5-5 5 5M5 19.5h14" />,
  restore: <path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3M4.5 4.5v4h4" />,
  arrowLeft: <path d="M15 6l-6 6 6 6" />,
  arrowRight: <path d="m9 6 6 6-6 6" />,
  filter: <path d="M4 5.5h16l-6.2 7.3V19l-3.6-1.8v-4.4z" />,
  sort: <path d="M8 4v16M4.5 16.5 8 20l3.5-3.5M16 20V4M12.5 7.5 16 4l3.5 3.5" />,
  stop: <rect x="6.5" y="6.5" width="11" height="11" rx="2" />,
};
export function Icon({ name, size = 18, className }: { name: keyof typeof paths | string; size?: number; className?: string }) {
  return (
    <svg className={'icon ' + (className ?? '')} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {paths[name]}
    </svg>
  );
}

/* -------------------------------------------------------------- popover */

export function Popover({ anchor, onClose, children, align = 'start', className }: { anchor: DOMRect | HTMLElement | null; onClose: () => void; children: ReactNode; align?: 'start' | 'end'; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    if (!anchor || !ref.current) return;
    const r = anchor instanceof HTMLElement ? anchor.getBoundingClientRect() : anchor;
    const el = ref.current.getBoundingClientRect();
    let left = align === 'end' ? r.right - el.width : r.left;
    let top = r.bottom + 6;
    left = Math.max(8, Math.min(left, window.innerWidth - el.width - 8));
    if (top + el.height > window.innerHeight - 8) top = Math.max(8, r.top - el.height - 6);
    setPos({ left, top });
  }, [anchor, align]);
  useEffect(() => {
    const down = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    const t = setTimeout(() => document.addEventListener('pointerdown', down), 0);
    document.addEventListener('keydown', key);
    return () => {
      clearTimeout(t);
      document.removeEventListener('pointerdown', down);
      document.removeEventListener('keydown', key);
    };
  }, [onClose]);
  if (!anchor) return null;
  return createPortal(
    <div ref={ref} className={'popover ' + (className ?? '')} style={{ left: pos?.left ?? -9999, top: pos?.top ?? -9999 }}>
      {children}
    </div>,
    document.body,
  );
}

export interface MenuItem { label: string; icon?: string; danger?: boolean; onSelect: () => void; hint?: string }
export function Menu({ items }: { items: (MenuItem | 'sep')[] }) {
  return (
    <div className="menu" role="menu">
      {items.map((it, i) =>
        it === 'sep' ? (
          <div key={i} className="menu-sep" />
        ) : (
          <button key={i} role="menuitem" className={'menu-item' + (it.danger ? ' danger' : '')} onClick={it.onSelect}>
            {it.icon && <Icon name={it.icon} size={16} />}
            <span>{it.label}</span>
            {it.hint && <kbd>{it.hint}</kbd>}
          </button>
        ),
      )}
    </div>
  );
}

/** Button that opens a menu. */
export function MenuButton({ items, label, icon = 'more', className, align = 'end' }: { items: (MenuItem | 'sep')[]; label: string; icon?: string; className?: string; align?: 'start' | 'end' }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  return (
    <>
      <button className={'icon-btn ' + (className ?? '')} aria-label={label} title={label} onClick={(e) => setAnchor(anchor ? null : e.currentTarget)}>
        <Icon name={icon} />
      </button>
      {anchor && (
        <Popover anchor={anchor} onClose={() => setAnchor(null)} align={align}>
          <Menu items={items.map((it) => (it === 'sep' ? it : { ...it, onSelect: () => (setAnchor(null), it.onSelect()) }))} />
        </Popover>
      )}
    </>
  );
}

/* ---------------------------------------------------------------- modal */

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [onClose]);
  return createPortal(
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={'modal' + (wide ? ' wide' : '')} role="dialog" aria-modal="true" aria-label={title}>
        <header className="modal-head">
          <h2>{title}</h2>
          <button className="icon-btn" aria-label="Close" onClick={onClose}>
            <Icon name="close" />
          </button>
        </header>
        <div className="modal-body">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

/* ---------------------------------------------------------------- toast */

let toasts: { id: number; text: string; kind: 'info' | 'error' }[] = [];
const tl = new Set<() => void>();
export function toast(text: string, kind: 'info' | 'error' = 'info') {
  const id = Date.now() + Math.random();
  toasts = [...toasts, { id, text, kind }];
  tl.forEach((l) => l());
  setTimeout(() => {
    toasts = toasts.filter((t) => t.id !== id);
    tl.forEach((l) => l());
  }, kind === 'error' ? 6000 : 3000);
}
export function Toasts() {
  const list = useSyncExternalStore(
    (l) => {
      tl.add(l);
      return () => tl.delete(l);
    },
    () => toasts,
  );
  return (
    <div className="toasts" role="status" aria-live="polite">
      {list.map((t) => (
        <div key={t.id} className={'toast ' + t.kind}>
          {t.text}
        </div>
      ))}
    </div>
  );
}

/* ---------------------------------------------------------- emoji input */

const EMOJI = '📄 📝 💡 🧠 📚 🔖 ✅ 🎯 📓 🗓️ 🌱 🔥 ⭐ 🧪 🧭 🛠️ 💬 🎨 🎵 💪 🍎 💰 🏠 ✈️ 🧘 📈 🔬 🗂️ 📌 ❓'.split(' ');
export function IconPicker({ anchor, onPick, onClose }: { anchor: HTMLElement; onPick: (v: string) => void; onClose: () => void }) {
  const [v, setV] = useState('');
  return (
    <Popover anchor={anchor} onClose={onClose}>
      <div className="emoji-picker">
        <div className="emoji-grid">
          {EMOJI.map((e) => (
            <button key={e} onClick={() => onPick(e)} aria-label={'Icon ' + e}>
              {e}
            </button>
          ))}
        </div>
        <form
          className="emoji-custom"
          onSubmit={(e) => {
            e.preventDefault();
            if (v.trim()) onPick([...v.trim()][0]);
          }}
        >
          <input value={v} onChange={(e) => setV(e.target.value)} placeholder="Or type any emoji" aria-label="Custom icon" />
          <button type="button" className="text-btn" onClick={() => onPick('')}>
            Remove
          </button>
        </form>
      </div>
    </Popover>
  );
}

export const PageIcon = ({ icon, kind }: { icon: string; kind: string }) =>
  icon ? <span className="page-emoji">{icon}</span> : <Icon name={kind === 'database' ? 'database' : 'page'} size={16} className="page-glyph" />;
