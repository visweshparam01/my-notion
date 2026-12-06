import { useSyncExternalStore } from 'react';
import type { Editor, Range } from '@tiptap/core';
import type { SuggestionOptions, SuggestionProps, SuggestionKeyDownProps } from '@tiptap/suggestion';

export interface SuggestItem {
  key: string;
  label: string;
  hint?: string;
  icon?: string;
  run: (editor: Editor, range: Range) => void;
}

interface State {
  open: boolean;
  items: SuggestItem[];
  index: number;
  rect: DOMRect | null;
  kind: 'slash' | 'link';
  pick: (i: number) => void;
}
let state: State = { open: false, items: [], index: 0, rect: null, kind: 'slash', pick: () => {} };
const ls = new Set<() => void>();
const set = (s: Partial<State>) => {
  state = { ...state, ...s };
  ls.forEach((l) => l());
};
export function useSuggestState() {
  return useSyncExternalStore(
    (l) => {
      ls.add(l);
      return () => ls.delete(l);
    },
    () => state,
  );
}
export function setSuggestIndex(i: number) {
  set({ index: i });
}

/** Shared popup renderer for the "/" block menu and the "[[" page-link menu. */
export function makeRender(kind: State['kind']): SuggestionOptions<SuggestItem>['render'] {
  return () => {
    let props: SuggestionProps<SuggestItem> | null = null;
    let lastQuery = '';
    const sync = (p: SuggestionProps<SuggestItem>) => {
      props = p;
      const queryChanged = p.query !== lastQuery;
      lastQuery = p.query;
      set({
        open: true,
        kind,
        items: p.items,
        index: queryChanged || state.kind !== kind ? 0 : Math.min(state.index, Math.max(0, p.items.length - 1)),
        rect: p.clientRect?.() ?? null,
        pick: (i) => {
          const it = p.items[i];
          if (it) p.command(it);
        },
      });
    };
    return {
      onStart: (p) => {
        lastQuery = p.query;
        set({ index: 0, kind });
        sync(p);
      },
      onUpdate: (p) => sync(p),
      onKeyDown: ({ event }: SuggestionKeyDownProps) => {
        if (!props) return false;
        const n = props.items.length;
        if (event.key === 'ArrowDown') {
          set({ index: n ? (state.index + 1) % n : 0 });
          return true;
        }
        if (event.key === 'ArrowUp') {
          set({ index: n ? (state.index - 1 + n) % n : 0 });
          return true;
        }
        if (event.key === 'Enter' || event.key === 'Tab') {
          if (!n) return false;
          state.pick(state.index);
          return true;
        }
        if (event.key === 'Escape') {
          set({ open: false });
          return true;
        }
        return false;
      },
      onExit: () => {
        props = null;
        set({ open: false, items: [] });
      },
    };
  };
}
