// Client-side dashboard: reads the state from the URL, renders the current layout, redraws on every change.
import * as echarts from 'echarts/core';
import { BarChart, HeatmapChart, LineChart, SankeyChart, TreemapChart } from 'echarts/charts';
import {
  GridComponent, LegendComponent, MarkAreaComponent, MarkLineComponent, MarkPointComponent,
  TitleComponent, TooltipComponent, VisualMapComponent,
} from 'echarts/components';
import { SVGRenderer } from 'echarts/renderers';
import { ALWAYS, CHARTS } from '../lib/charts';
import { CATEGORIES, CHANNELS, MONTHS, SERVICE_LEVELS, mLong, mShort, type MetricKey } from '../lib/data';
import { esc } from '../lib/format';
import {
  FILTER_KEYS, SCORECARD, TABS, context, insightList, insightSet, isFiltered, otherMonth, readState, tiles, writeState,
  type Ctx, type State, type Tab,
} from '../lib/model';

echarts.use([
  BarChart, LineChart, HeatmapChart, SankeyChart, TreemapChart, GridComponent, LegendComponent, TooltipComponent,
  TitleComponent, MarkAreaComponent, MarkLineComponent, MarkPointComponent, VisualMapComponent, SVGRenderer,
]);

type Layout = 'overview' | 'explorer';
type Question = Exclude<Tab, 'exec' | 'variance'>;

const QUESTIONS: Record<Question, { h: string; p: string; kpis: MetricKey[]; trends: string[]; compare: string[] }> = {
  track: {
    h: '1 · Are we on track?', p: 'Revenue, orders and order size. Growth is split into more orders vs bigger orders.',
    kpis: ['revenue', 'revenue_7d', 'orders', 'aov'],
    trends: ['rev', 'oa', 'daily', 'cattrend', 'weekday'], compare: ['v_track', 'bridge', 'catdelta', 'rev'],
  },
  loss: {
    h: '2 · Where are we losing revenue?', p: 'Cancellations and returns, and which categories and sizes over-index.',
    kpis: ['cancellation_rate', 'return_rate'],
    trends: ['mix', 'catc', 'lostcat', 'heat'], compare: ['v_loss', 'mixcmp', 'catccmp', 'lostcat'],
  },
  fulfil: {
    h: '3 · Is fulfilment working?',
    p: 'Amazon vs Merchant. Amazon orders never reach “Delivered”, so shipped and delivered are combined. The data has no courier names, and service level mirrors the channel.',
    kpis: ['cancellation_rate', 'return_rate'],
    trends: ['ful', 'pend', 'sankey'], compare: ['fulcmp', 'fulccmp', 'mixcmp'],
  },
  growth: {
    h: '4 · What drives growth?', p: 'Categories, SKUs, promotions, and B2B vs B2C.',
    kpis: ['revenue', 'aov'],
    trends: ['cat', 'promo', 'b2b', 'tree', 'pareto', 'sku'], compare: ['catdelta', 'segcmp', 'sku', 'movers'],
  },
};
const EXPLORER = ['rev', 'bridge', 'daily', 'oa', 'cattrend', 'weekday', 'mix', 'catc', 'lostcat', 'heat', 'ful', 'pend', 'sankey', 'cat', 'catdelta', 'promo', 'b2b', 'tree', 'pareto'];
const FILTER_LABEL: Record<string, string> = { c: 'Category', f: 'Fulfilment', b2b: 'Customer', promo: 'Promotion', sl: 'Service level' };
const VALUE_LABEL: Record<string, Record<string, string>> = {
  b2b: { true: 'B2B', false: 'B2C' }, promo: { true: 'With promo', false: 'No promo' },
};

const $ = <T extends HTMLElement = HTMLElement>(id: string): T | null => document.getElementById(id) as T | null;
const charts = new Map<string, echarts.ECharts>();
const ro = new ResizeObserver(() => charts.forEach((c) => c.resize()));
let state: State;
let layoutName: Layout;

// ---------- markup ----------
const text = (v: string | ((x: Ctx) => string), x: Ctx) => (typeof v === 'function' ? v(x) : v);
function card(k: string, x: Ctx): string {
  const c = CHARTS[k];
  if (!c) return '';
  const body = c.html ? `<div class="scroll" data-h="${k}"></div>` : `<div class="ch" data-c="${k}"${c.h ? ` style="height:${c.h}px"` : ''}></div>`;
  return `<div class="card"${c.wide ? ' data-wide' : ''}><h3 data-t="${k}">${esc(text(c.t, x))}</h3><p class="mut sm" data-s="${k}"></p>${body}</div>`;
}
const grid = (ks: string[], x: Ctx, cls = 'grid') => `<div class="${cls}">${ks.map((k) => card(k, x)).join('')}</div>`;

function overviewBody(x: Ctx): string {
  const t = state.tab;
  if (t === 'exec') {
    return `<div class="two compact"><div><h2 class="h2top">Key insights</h2><div data-ins="links"></div></div>`
      + `<div><h2 class="h2top">Scorecard</h2><div data-k="${SCORECARD.join(',')}"></div></div></div>${grid(['rev', 'bridge'], x)}`;
  }
  if (t === 'variance') {
    return `<h2>MoM variance</h2><p class="mut" data-vdesc></p><div data-ins="links"></div>${grid(['variance', 'movers', 'cancmovers'], x)}`;
  }
  const q = QUESTIONS[t], cmp = state.view === 'compare';
  return `<section aria-labelledby="qh"><h2 id="qh">${esc(q.h)}</h2><p class="mut">${esc(q.p)}</p>`
    + `<div class="seg" role="group" aria-label="View"><button type="button" data-view="trends" aria-pressed="${!cmp}">Trends</button>`
    + `<button type="button" data-view="compare" aria-pressed="${cmp}">Comparison: <span data-pair></span></button></div>`
    + `<div data-k="${q.kpis.join(',')}"></div>${grid(cmp ? q.compare : q.trends, x)}</section>`;
}

function explorerBody(x: Ctx): string {
  return `<div class="compact"><div data-k="${SCORECARD.join(',')}"></div></div>`
    + `<details class="insd"><summary>Key insights</summary><div data-ins=""></div></details>`
    + grid(EXPLORER, x, 'g3') + grid(['sku'], x);
}

// ---------- render ----------
function layout(): void {
  charts.forEach((c) => c.dispose());
  charts.clear();
  ro.disconnect();
  const root = $('root');
  if (!root) return;
  const x = context(state);
  root.innerHTML = layoutName === 'overview' ? overviewBody(x) : explorerBody(x);
  document.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((b) => {
    const on = b.dataset['tab'] === state.tab;
    b.setAttribute('aria-selected', String(on));
    b.tabIndex = on ? 0 : -1;
  });
  root.querySelectorAll<HTMLButtonElement>('[data-view]').forEach((b) =>
    b.addEventListener('click', () => { state.view = b.dataset['view'] === 'compare' ? 'compare' : 'trends'; commit(true); }));
  root.querySelectorAll('.ch').forEach((e) => ro.observe(e));
  draw(x);
}

function draw(x: Ctx = context(state)): void {
  const set = insightSet(state);
  const hl = $('hl');
  if (hl) hl.textContent = set?.headline ?? 'E-commerce operations';
  const sub = $('sub');
  if (sub) sub.textContent = `Comparing ${mLong(state.cm)} with ${mLong(state.bm)}`;

  const fnote = $('fnote');
  if (fnote) {
    const active = FILTER_KEYS.filter((k) => state[k]).map((k) => `${FILTER_LABEL[k]}: ${VALUE_LABEL[k]?.[state[k]] ?? state[k]}`);
    fnote.hidden = !active.length;
    fnote.textContent = active.length
      ? `Filtered by ${active.join(' · ')}. Order counts can run slightly high when filtered: an order with items in two categories counts once in each.`
      : '';
  }

  document.querySelectorAll<HTMLElement>('[data-pair]').forEach((e) => { e.textContent = `${mShort(state.cm)} vs ${mShort(state.bm)}`; });
  document.querySelectorAll<HTMLElement>('[data-vdesc]').forEach((e) => {
    e.textContent = `Everything behind the headline insights for ${mLong(state.cm)} vs ${mLong(state.bm)}: the full rule output, every metric, and the segments that moved most.`;
  });
  document.querySelectorAll<HTMLElement>('[data-ins]').forEach((e) => { e.innerHTML = insightList(state, e.dataset['ins'] === 'links' && layoutName === 'overview'); });
  document.querySelectorAll<HTMLElement>('[data-k]').forEach((e) => { e.innerHTML = tiles(x, (e.dataset['k'] ?? '').split(',') as MetricKey[]); });
  document.querySelectorAll<HTMLElement>('[data-t]').forEach((e) => { const c = CHARTS[e.dataset['t'] ?? '']; if (c) e.textContent = text(c.t, x); });
  document.querySelectorAll<HTMLElement>('[data-s]').forEach((e) => {
    const c = CHARTS[e.dataset['s'] ?? ''];
    if (!c) return;
    const s = text(c.s, x);
    e.textContent = c.unfiltered && isFiltered(state) ? `${s}. The filters don’t apply to this one.` : s;
  });
  document.querySelectorAll<HTMLElement>('[data-h]').forEach((e) => { const c = CHARTS[e.dataset['h'] ?? '']; if (c?.html) e.innerHTML = c.html(x); });
  document.querySelectorAll<HTMLElement>('[data-c]').forEach((e) => {
    const k = e.dataset['c'] ?? '';
    let opt = null;
    try {
      opt = x.empty && !ALWAYS.has(k) ? null : (CHARTS[k]?.f?.(x) ?? null);
    } catch (err) {
      console.error(k, err);
    }
    const existing = charts.get(k);
    if (!opt) {
      existing?.dispose();
      charts.delete(k);
      e.innerHTML = '<div class="empty">No orders match these filters.</div>';
      return;
    }
    let chart = existing;
    if (!chart) {
      e.innerHTML = '';
      chart = echarts.init(e, null, { renderer: 'svg' });
      charts.set(k, chart);
    }
    chart.setOption(opt, true);
  });
}

/** Save the state to the URL and redraw. `rebuild` re-lays out the page (tab or view changed). */
function commit(rebuild: boolean): void {
  const qs = writeState(state);
  history.replaceState(null, '', `${location.pathname}${qs}${location.hash}`);
  document.querySelectorAll<HTMLAnchorElement>('[data-layout-link]').forEach((a) => {
    const href = a.getAttribute('href')?.split('?')[0] ?? '';
    a.setAttribute('href', `${href}${qs}`);
  });
  syncControls();
  if (rebuild) layout(); else draw();
}

// ---------- controls ----------
const sel = (id: string) => $<HTMLSelectElement>(id);
function syncControls(): void {
  const cm = sel('cm'), bm = sel('bm');
  if (cm) cm.value = state.cm;
  if (bm) bm.value = state.bm;
  FILTER_KEYS.forEach((k) => { const e = sel(`f-${k}`); if (e) e.value = state[k]; });
}

function validateFilters(): void {
  const ok: Record<string, string[]> = { c: CATEGORIES, f: CHANNELS, sl: SERVICE_LEVELS, b2b: ['true', 'false'], promo: ['true', 'false'] };
  FILTER_KEYS.forEach((k) => { if (state[k] && !ok[k]?.includes(state[k])) state[k] = ''; });
}

function bind(): void {
  (['cm', 'bm'] as const).forEach((id) => sel(id)?.addEventListener('change', (e) => {
    const v = (e.target as HTMLSelectElement).value;
    if (!MONTHS.includes(v)) return;
    state[id] = v;
    if (state.cm === state.bm) state[id === 'cm' ? 'bm' : 'cm'] = otherMonth(v);
    commit(false);
  }));
  FILTER_KEYS.forEach((k) => sel(`f-${k}`)?.addEventListener('change', (e) => {
    state[k] = (e.target as HTMLSelectElement).value;
    commit(false);
  }));
  $('reset')?.addEventListener('click', () => {
    state = { ...readState(''), tab: state.tab, view: state.view };
    commit(false);
  });

  const tabs = [...document.querySelectorAll<HTMLButtonElement>('[data-tab]')];
  const go = (t: string | undefined, focus = false) => {
    const tab = TABS.find(([k]) => k === t)?.[0];
    if (!tab) return;
    state.tab = tab;
    commit(true);
    if (focus) document.querySelector<HTMLButtonElement>(`[data-tab="${tab}"]`)?.focus();
  };
  tabs.forEach((b, i) => {
    b.addEventListener('click', () => go(b.dataset['tab']));
    b.addEventListener('keydown', (e) => {
      const n = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : -2;
      if (n === -2) return;
      e.preventDefault();
      go(tabs[(n + tabs.length) % tabs.length]?.dataset['tab'], true);
    });
  });
  // "See On track →" buttons inside the insight list
  $('root')?.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-goto]');
    if (!b) return;
    state.view = 'trends';
    go(b.dataset['goto']);
    $('root')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  $('theme')?.addEventListener('click', () => {
    const next = document.documentElement.dataset['theme'] === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset['theme'] = next;
    try { localStorage.setItem('theme', next); } catch { /* private mode */ }
    updateThemeButton();
    draw();
  });
}

function updateThemeButton(): void {
  const b = $('theme');
  if (!b) return;
  const dark = document.documentElement.dataset['theme'] === 'dark';
  const l = b.querySelector('.label');
  if (l) l.textContent = dark ? 'Dark mode' : 'Light mode';
  b.title = dark ? 'Switch to light mode' : 'Switch to dark mode';
  b.setAttribute('aria-pressed', String(dark));
}

export function start(name: Layout): void {
  layoutName = name;
  state = readState(location.search);
  validateFilters();
  bind();
  updateThemeButton();
  commit(true);
}
