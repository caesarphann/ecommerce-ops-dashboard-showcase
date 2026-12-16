// Page state (filters, compare picker, tab) and the filtered metric series every chart reads.
import {
  CUBE, DAILY, EXCLUDED, INSIGHTS, KPIS, METRICS, MONTHS, MONTH_END, mShort,
  type CubeRow, type DayRow, type MetricKey,
} from './data';
import { esc, int, money, pct, pts } from './format';

export const FILTER_KEYS = ['c', 'f', 'b2b', 'promo', 'sl'] as const;
export type FilterKey = (typeof FILTER_KEYS)[number];
export const TABS = [
  ['exec', 'Executive insights'],
  ['track', 'On track'],
  ['loss', 'Losing revenue'],
  ['fulfil', 'Fulfilment'],
  ['growth', 'Growth'],
  ['variance', 'MoM variance'],
] as const;
export type Tab = (typeof TABS)[number][0];
export type View = 'trends' | 'compare';

export interface State extends Record<FilterKey, string> {
  cm: string; bm: string; tab: Tab; view: View;
}

const last = MONTHS[MONTHS.length - 1] ?? '';
const prev = MONTHS[MONTHS.length - 2] ?? last;
export const DEFAULTS: State = { cm: last, bm: prev, c: '', f: '', b2b: '', promo: '', sl: '', tab: 'exec', view: 'trends' };

/** Read state from the query string, ignoring anything invalid, so links can be shared. */
export function readState(search: string): State {
  const q = new URLSearchParams(search);
  const s: State = { ...DEFAULTS };
  const cm = q.get('cm'), bm = q.get('bm');
  if (cm && MONTHS.includes(cm)) s.cm = cm;
  if (bm && MONTHS.includes(bm)) s.bm = bm;
  if (s.cm === s.bm) s.bm = otherMonth(s.cm);
  for (const k of FILTER_KEYS) s[k] = q.get(k) ?? '';
  const tab = q.get('tab');
  if (TABS.some(([t]) => t === tab)) s.tab = tab as Tab;
  if (q.get('view') === 'compare') s.view = 'compare';
  return s;
}

/** Query string for the state, leaving out defaults so the URL stays short. */
export function writeState(s: State): string {
  const q = new URLSearchParams();
  (Object.keys(DEFAULTS) as (keyof State)[]).forEach((k) => { if (s[k] !== DEFAULTS[k]) q.set(k, s[k]); });
  const str = q.toString();
  return str ? `?${str}` : '';
}

/** The month next to `m`, used when both pickers would show the same month. */
export function otherMonth(m: string): string {
  const i = MONTHS.indexOf(m);
  return MONTHS[i > 0 ? i - 1 : 1] ?? m;
}

export const isFiltered = (s: State): boolean => FILTER_KEYS.some((k) => s[k] !== '');

const match = (s: State) => (r: CubeRow | DayRow): boolean =>
  FILTER_KEYS.every((k) => !s[k] || String(r[k]) === s[k]);

export const sum = <T>(rs: readonly T[], f: (r: T) => number): number => rs.reduce((a, r) => a + f(r), 0);
export const isRevenue = (r: CubeRow): boolean => !EXCLUDED.includes(r.sg);
export const orders = (rs: readonly CubeRow[]): number => sum(rs, (r) => r.o);
export const revenue = (rs: readonly CubeRow[]): number => sum(rs.filter(isRevenue), (r) => r.r);
/** Share of distinct orders with a line in `group`. */
export const rateOf = (rs: readonly CubeRow[], group: string): number => {
  const n = orders(rs);
  return n ? orders(rs.filter((r) => r.sg === group)) / n : 0;
};

export interface Ctx {
  s: State;
  rs: CubeRow[];
  days: DayRow[];
  filtered: boolean;
  empty: boolean;
  series: Record<MetricKey, number[]>;
  allOrders: number[];
  ci: number;
  bi: number;
}

/** Everything the charts need for the current state. Unfiltered KPIs come from kpis.json (exact, DECISIONS #10). */
export function context(s: State): Ctx {
  const keep = match(s);
  const rs = CUBE.filter(keep);
  const days = DAILY.filter(keep);
  const filtered = isFiltered(s);
  const series = {} as Record<MetricKey, number[]>;
  let allOrders: number[];
  if (!filtered) {
    for (const k of Object.keys(METRICS) as MetricKey[]) series[k] = MONTHS.map((m) => KPIS[m]?.[k] ?? 0);
    allOrders = MONTHS.map((m) => KPIS[m]?.all_orders ?? 0);
  } else {
    const byM = MONTHS.map((m) => rs.filter((r) => r.m === m));
    const rev = byM.map((x) => x.filter(isRevenue));
    series.revenue = rev.map((x) => sum(x, (r) => r.r));
    series.orders = rev.map(orders);
    series.units = rev.map((x) => sum(x, (r) => r.u));
    series.aov = series.revenue.map((v, i) => (series.orders[i] ? v / (series.orders[i] ?? 1) : 0));
    series.cancellation_rate = byM.map((x) => rateOf(x, 'Cancelled'));
    series.return_rate = byM.map((x) => rateOf(x, 'Returned'));
    series.revenue_lost = byM.map((x) => sum(x.filter((r) => !isRevenue(r)), (r) => r.r));
    series.revenue_7d = MONTHS.map((m) => {
      const end = MONTH_END[m] ?? '';
      const start = shiftDate(end, -6);
      return sum(days.filter((d) => d.m === m && d.d >= start && d.d <= end), (d) => d.r);
    });
    allOrders = byM.map(orders);
  }
  return {
    s, rs, days, filtered, empty: rs.length === 0, series, allOrders,
    ci: MONTHS.indexOf(s.cm), bi: MONTHS.indexOf(s.bm),
  };
}

export function shiftDate(d: string, n: number): string {
  const t = new Date(`${d}T12:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}

// ---------- KPI tiles, chips, variance table, insights ----------
export const SCORECARD: MetricKey[] = ['revenue', 'revenue_7d', 'orders', 'aov', 'cancellation_rate', 'return_rate'];
export const VARIANCE_ALL: MetricKey[] = [...SCORECARD, 'units', 'revenue_lost'];

export function fmt(k: MetricKey): (v: number) => string {
  const f = METRICS[k].format;
  if (f === 'rate') return (v) => pct(v);
  if (f === 'integer') return int;
  return k === 'aov' ? (v) => `$${v.toFixed(0)}` : money;
}

export const EMPTY = '<div class="empty">No orders match these filters.</div>';

/** Green ↑ improved / red ↓ declined, judged by whether the metric got better (DECISIONS #9). */
export function chip(k: MetricKey, c: number, p: number): string {
  const m = METRICS[k];
  if (!p && !c) return '<span class="chip">n/a</span>';
  const d = c - p;
  if (Math.abs(d) < 1e-9) return '<span class="chip">unchanged</span>';
  const good = m.better === 'lower' ? d < 0 : d > 0;
  const amt = m.format === 'rate' ? pts(d) : p ? `${Math.abs((d / p) * 100).toFixed(1)}%` : 'new';
  return `<span class="chip ${good ? 'up' : 'dn'}">${good ? '↑' : '↓'} ${amt} · ${good ? 'improved' : 'declined'}</span>`;
}

/** Empty state when the selected or baseline month has no orders under the filters. */
export function monthGap(x: Ctx): string | null {
  if (x.empty) return EMPTY;
  const miss = [x.s.cm, x.s.bm].filter((_, i) => !(x.allOrders[i === 0 ? x.ci : x.bi] ?? 0));
  return miss.length ? `<div class="empty">No orders in ${miss.map(mShort).join(' or ')} match these filters.</div>` : null;
}

export function tiles(x: Ctx, keys: readonly MetricKey[]): string {
  const gap = monthGap(x);
  if (gap) return gap;
  const cm = mShort(x.s.cm), bm = mShort(x.s.bm);
  const out = keys.map((k) => {
    const m = METRICS[k], f = fmt(k), v = x.series[k], c = v[x.ci] ?? 0, p = v[x.bi] ?? 0;
    return `<div class="kpi"><span class="mut sm">${esc(m.label)} · ${cm}</span><b>${f(c)}</b>${chip(k, c, p)}`
      + `<span class="mut sm base">${bm}: ${f(p)}${m.better === 'lower' ? ' · lower is better' : ''}</span></div>`;
  });
  return `<div class="kpis" data-n="${keys.length}">${out.join('')}</div>`;
}

export function varianceTable(x: Ctx, keys: readonly MetricKey[]): string {
  const gap = monthGap(x);
  if (gap) return gap;
  const rows = keys.map((k) => {
    const m = METRICS[k], f = fmt(k), v = x.series[k], c = v[x.ci] ?? 0, p = v[x.bi] ?? 0, d = c - p;
    const good = m.better === 'lower' ? d < 0 : d > 0, cls = Math.abs(d) < 1e-9 ? '' : good ? 'up' : 'dn';
    const abs = m.format === 'rate' ? pts(d) : f(Math.abs(d));
    const rel = p ? `${good ? '↑' : '↓'} ${d >= 0 ? '+' : '−'}${Math.abs((d / p) * 100).toFixed(1)}%` : '–';
    return `<tr><td>${esc(m.label)}</td><td class="n">${f(p)}</td><td class="n"><b>${f(c)}</b></td>`
      + `<td class="n ${cls}">${d >= 0 ? '+' : '−'}${abs}</td><td class="n ${cls}">${rel}</td></tr>`;
  });
  return `<table class="var"><thead><tr><th>Metric</th><th class="n">${mShort(x.s.bm)}</th><th class="n">${mShort(x.s.cm)}</th>`
    + `<th class="n">Change</th><th class="n">Change %</th></tr></thead><tbody>${rows.join('')}</tbody></table>`;
}

const SEV: Record<string, [string, string, string]> = {
  critical: ['--crit', 'Critical', '⬤'],
  warning: ['--warn', 'Watch', '▲'],
  good: ['--good', 'Good news', '✔'],
  info: ['--s1', 'Note', '●'],
};
const SECTION_TAB: Record<string, Tab> = { track: 'track', loss: 'loss', fulfil: 'fulfil', growth: 'growth' };

export const insightSet = (s: State) => INSIGHTS[`${s.cm}|${s.bm}`];

/** Rule-generated insights for the month pair. `links` adds a button that opens the insight's tab. */
export function insightList(s: State, links: boolean, limit?: number): string {
  const all = insightSet(s)?.items ?? [];
  const list = limit ? all.slice(0, limit) : all;
  const note = isFiltered(s) ? '<p class="mut sm">Insights describe all orders; the filters above don’t change them.</p>' : '';
  if (!list.length) return `${note}<div class="empty">No metric moved past its threshold for this comparison.</div>`;
  const label = Object.fromEntries(TABS) as Record<Tab, string>;
  return `${note}<div class="ins">${list.map((i) => {
    const [c, l, icon] = SEV[i.severity] ?? SEV['info'] ?? ['--s1', 'Note', '●'];
    const tab = SECTION_TAB[i.section];
    const go = links && tab ? `<button type="button" class="link" data-goto="${tab}">See ${esc(label[tab])} →</button>` : '';
    return `<div class="in" style="--c:var(${c})"><span class="tag"><span aria-hidden="true">${icon}</span>${l}</span>`
      + `<b>${esc(i.headline)}</b><span></span><span class="mut">${esc(i.detail)} ${go}</span></div>`;
  }).join('')}</div>`;
}
