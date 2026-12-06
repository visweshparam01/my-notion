import { useEffect, useRef, useState } from 'react';
import { forceCenter, forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, type Simulation, type SimulationLinkDatum, type SimulationNodeDatum } from 'd3-force';
import { getPage, livePages, subscribe } from '../lib/store';
import { linkRows, onIndexChange } from '../lib/indexer';
import { openPage } from '../lib/router';

interface N extends SimulationNodeDatum { id: string; title: string; icon: string; kind: string; isRow: boolean; deg: number }
type L = SimulationLinkDatum<N> & { source: N | string; target: N | string };

export function GraphView() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const [orphans, setOrphans] = useState(() => localStorage.getItem('graphOrphans') !== '0');
  const [query, setQuery] = useState('');
  const [stats, setStats] = useState({ nodes: 0, links: 0 });
  const state = useRef({
    nodes: [] as N[],
    links: [] as L[],
    sim: null as Simulation<N, L> | null,
    k: 1,
    x: 0,
    y: 0,
    hover: null as N | null,
    query: '',
    neighbours: new Map<string, Set<string>>(),
  });
  state.current.query = query.trim().toLowerCase();

  useEffect(() => {
    const s = state.current;
    const cv = canvas.current!;
    const ctx = cv.getContext('2d')!;
    let raf = 0;
    let alive = true;

    const css = getComputedStyle(document.documentElement);
    const color = (v: string) => css.getPropertyValue(v).trim();

    const resize = () => {
      const r = wrap.current!.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      cv.width = r.width * dpr;
      cv.height = r.height * dpr;
      cv.style.width = r.width + 'px';
      cv.style.height = r.height + 'px';
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (!s.x && !s.y) {
        s.x = r.width / 2;
        s.y = r.height / 2;
      }
      draw();
    };

    const draw = () => {
      if (!alive) return;
      const r = wrap.current!.getBoundingClientRect();
      ctx.clearRect(0, 0, r.width, r.height);
      ctx.save();
      ctx.translate(s.x, s.y);
      ctx.scale(s.k, s.k);
      const focus = s.hover;
      const nb = focus ? s.neighbours.get(focus.id) : null;
      const q = s.query;
      const matches = (n: N) => !q || n.title.toLowerCase().includes(q);
      const line = color('--graph-line');
      const lineHot = color('--graph-line-hot');
      // links
      for (const l of s.links) {
        const a = l.source as N;
        const b = l.target as N;
        if (a.x == null || b.x == null) continue;
        const hot = focus && (a === focus || b === focus);
        ctx.strokeStyle = hot ? lineHot : line;
        ctx.globalAlpha = focus && !hot ? 0.25 : q && !(matches(a) && matches(b)) ? 0.25 : 1;
        ctx.lineWidth = (hot ? 1.6 : 0.9) / Math.sqrt(s.k);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y!);
        ctx.lineTo(b.x, b.y!);
        ctx.stroke();
      }
      // nodes
      const nodeC = color('--graph-node');
      const rowC = color('--graph-row');
      const dbC = color('--graph-db');
      for (const n of s.nodes) {
        if (n.x == null) continue;
        const dim = (focus && n !== focus && !nb?.has(n.id)) || !matches(n);
        const rad = radius(n);
        ctx.globalAlpha = dim ? 0.22 : 1;
        ctx.fillStyle = n.kind === 'database' ? dbC : n.isRow ? rowC : nodeC;
        ctx.beginPath();
        ctx.arc(n.x, n.y!, rad, 0, Math.PI * 2);
        ctx.fill();
        if (n === focus || (q && matches(n))) {
          ctx.strokeStyle = lineHot;
          ctx.lineWidth = 2 / s.k;
          ctx.beginPath();
          ctx.arc(n.x, n.y!, rad + 3 / s.k, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
      // labels
      ctx.fillStyle = color('--graph-label');
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      const fs = 12 / s.k;
      ctx.font = `italic ${fs}px Newsreader Variable, Georgia, serif`;
      for (const n of s.nodes) {
        if (n.x == null) continue;
        const show = n === focus || nb?.has(n.id) || (q && matches(n)) || s.k > 1.3 || (s.nodes.length <= 80 && s.k > 0.5) || (n.deg >= 4 && s.k > 0.6);
        if (!show) continue;
        const dim = (focus && n !== focus && !nb?.has(n.id)) || !matches(n);
        ctx.globalAlpha = dim ? 0.3 : 0.95;
        const t = (n.icon ? n.icon + ' ' : '') + (n.title.length > 38 ? n.title.slice(0, 36) + '…' : n.title);
        ctx.fillText(t, n.x, n.y! + radius(n) + 3 / s.k);
      }
      ctx.restore();
      ctx.globalAlpha = 1;
    };
    const radius = (n: N) => (n.kind === 'database' ? 6 : 3.5) + Math.sqrt(n.deg) * 2.2;

    const rebuild = async () => {
      const links = await linkRows();
      if (!alive) return;
      const pages = livePages().filter((p) => !p.isTemplate);
      const old = new Map(s.nodes.map((n) => [n.id, n]));
      const ids = new Set(pages.map((p) => p.id));
      const edges = links.filter((l) => ids.has(l.src) && ids.has(l.dst) && l.src !== l.dst);
      const deg = new Map<string, number>();
      const nbs = new Map<string, Set<string>>();
      for (const e of edges) {
        deg.set(e.src, (deg.get(e.src) ?? 0) + 1);
        deg.set(e.dst, (deg.get(e.dst) ?? 0) + 1);
        (nbs.get(e.src) ?? nbs.set(e.src, new Set()).get(e.src)!).add(e.dst);
        (nbs.get(e.dst) ?? nbs.set(e.dst, new Set()).get(e.dst)!).add(e.src);
      }
      const showOrphans = localStorage.getItem('graphOrphans') !== '0';
      s.nodes = pages
        .filter((p) => showOrphans || deg.get(p.id))
        .map((p) => {
          const o = old.get(p.id);
          return Object.assign(o ?? { x: (Math.random() - 0.5) * 300, y: (Math.random() - 0.5) * 300 }, {
            id: p.id,
            title: p.title || 'Untitled',
            icon: p.icon,
            kind: p.kind,
            isRow: !!p.dbId,
            deg: deg.get(p.id) ?? 0,
          }) as N;
        });
      const byId = new Map(s.nodes.map((n) => [n.id, n]));
      s.links = edges.filter((e) => byId.has(e.src) && byId.has(e.dst)).map((e) => ({ source: byId.get(e.src)!, target: byId.get(e.dst)! }));
      s.neighbours = nbs;
      setStats({ nodes: s.nodes.length, links: s.links.length });
      s.sim?.stop();
      s.sim = forceSimulation<N, L>(s.nodes)
        .force('link', forceLink<N, L>(s.links).id((d) => d.id).distance(85).strength(0.45))
        .force('charge', forceManyBody().strength(-240).distanceMax(500))
        .force('center', forceCenter(0, 0))
        .force('x', forceX(0).strength(0.04))
        .force('y', forceY(0).strength(0.04))
        .force('collide', forceCollide<N>().radius((n) => radius(n) + 4))
        .alpha(old.size ? 0.3 : 1)
        .on('tick', () => {
          cancelAnimationFrame(raf);
          raf = requestAnimationFrame(draw);
        });
    };

    // ---- pointer interaction: pan, zoom, pinch, drag nodes, click to open
    const pointers = new Map<number, { x: number; y: number }>();
    let dragNode: N | null = null;
    let moved = 0;
    let pinchDist = 0;
    const toWorld = (cx: number, cy: number) => {
      const r = cv.getBoundingClientRect();
      return { x: (cx - r.left - s.x) / s.k, y: (cy - r.top - s.y) / s.k };
    };
    const hit = (cx: number, cy: number) => {
      const p = toWorld(cx, cy);
      let best: N | null = null;
      let bd = Infinity;
      for (const n of s.nodes) {
        const d = Math.hypot(n.x! - p.x, n.y! - p.y);
        if (d < radius(n) + 8 / s.k && d < bd) {
          best = n;
          bd = d;
        }
      }
      return best;
    };
    const down = (e: PointerEvent) => {
      cv.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      moved = 0;
      if (pointers.size === 1) {
        dragNode = hit(e.clientX, e.clientY);
        if (dragNode) {
          dragNode.fx = dragNode.x;
          dragNode.fy = dragNode.y;
        }
      } else if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
        if (dragNode) {
          dragNode.fx = dragNode.fy = null;
          dragNode = null;
        }
      }
    };
    const zoomAt = (cx: number, cy: number, factor: number) => {
      const r = cv.getBoundingClientRect();
      const k = Math.max(0.15, Math.min(5, s.k * factor));
      const px = cx - r.left;
      const py = cy - r.top;
      s.x = px - ((px - s.x) * k) / s.k;
      s.y = py - ((py - s.y) * k) / s.k;
      s.k = k;
      draw();
    };
    const move = (e: PointerEvent) => {
      const prev = pointers.get(e.pointerId);
      if (!prev) {
        const h = hit(e.clientX, e.clientY);
        if (h !== s.hover) {
          s.hover = h;
          cv.style.cursor = h ? 'pointer' : 'grab';
          draw();
        }
        return;
      }
      const dx = e.clientX - prev.x;
      const dy = e.clientY - prev.y;
      moved += Math.abs(dx) + Math.abs(dy);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinchDist) zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, d / pinchDist);
        pinchDist = d;
        return;
      }
      if (dragNode) {
        const p = toWorld(e.clientX, e.clientY);
        dragNode.fx = p.x;
        dragNode.fy = p.y;
        s.hover = dragNode;
        s.sim?.alphaTarget(0.25).restart();
      } else {
        s.x += dx;
        s.y += dy;
        draw();
      }
    };
    const up = (e: PointerEvent) => {
      pointers.delete(e.pointerId);
      if (dragNode) {
        const n = dragNode;
        n.fx = n.fy = null;
        s.sim?.alphaTarget(0);
        if (moved < 6) openPage(n.id);
      }
      dragNode = null;
      if (pointers.size < 2) pinchDist = 0;
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * 0.0015));
    };
    const leave = () => {
      if (s.hover && !dragNode) {
        s.hover = null;
        draw();
      }
    };
    cv.addEventListener('pointerdown', down);
    cv.addEventListener('pointermove', move);
    cv.addEventListener('pointerup', up);
    cv.addEventListener('pointercancel', up);
    cv.addEventListener('pointerleave', leave);
    cv.addEventListener('wheel', wheel, { passive: false });
    const ro = new ResizeObserver(resize);
    ro.observe(wrap.current!);
    resize();
    rebuild();
    let t: ReturnType<typeof setTimeout>;
    const later = () => {
      clearTimeout(t);
      t = setTimeout(rebuild, 600);
    };
    const un1 = onIndexChange(later);
    const un2 = subscribe(later);
    (s as any).redraw = draw;
    (s as any).rebuild = rebuild;
    return () => {
      alive = false;
      s.sim?.stop();
      cancelAnimationFrame(raf);
      ro.disconnect();
      un1();
      un2();
      clearTimeout(t);
    };
  }, []);

  useEffect(() => {
    (state.current as any).redraw?.();
  }, [query]);

  return (
    <div className="graph-page">
      <div className="graph-bar">
        <h1>Graph</h1>
        <input className="field" type="search" placeholder="Highlight thoughts" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Highlight pages by name" />
        <label className="toggle">
          <input
            type="checkbox"
            checked={orphans}
            onChange={(e) => {
              setOrphans(e.target.checked);
              localStorage.setItem('graphOrphans', e.target.checked ? '1' : '0');
              (state.current as any).rebuild?.();
            }}
          />
          Show unlinked pages
        </label>
        <span className="muted small">
          {stats.nodes} {stats.nodes === 1 ? 'page' : 'pages'}, {stats.links} {stats.links === 1 ? 'connection' : 'connections'}
        </span>
      </div>
      <div className="graph-canvas" ref={wrap}>
        <canvas ref={canvas} aria-label="Graph of pages and the links between them. Click a page to open it." role="img" />
        {stats.nodes === 0 && (
          <div className="graph-empty">
            <p>Your graph is empty. Create pages and connect them by typing [[ inside a page.</p>
          </div>
        )}
        <div className="graph-legend" aria-hidden="true">
          <span><i className="dot d-page" /> Page</span>
          <span><i className="dot d-row" /> Database row</span>
          <span><i className="dot d-db" /> Database</span>
        </div>
      </div>
    </div>
  );
}

export { getPage };
