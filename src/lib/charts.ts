// Chart and table registry. Each entry answers one of the four questions (DECISIONS #3).
// `f` returns an ECharts option (or null for the empty state); `html` returns a table.
import type { EChartsCoreOption } from 'echarts/core';
import {
  CATEGORIES, CATSIZE, CHANNELS, MONTHS, PARETO, SKUS, STATUS_GROUPS, mShort,
  type CubeRow,
} from './data';
import { esc, int, money, pct, pts, signed } from './format';
import {
  EMPTY, VARIANCE_ALL, isRevenue, orders, rateOf, revenue, sum, varianceTable, type Ctx,
} from './model';

type Opt = EChartsCoreOption;
interface P { value: number; dataIndex: number; name: string; seriesName: string }
interface PV { value: [number, number, number]; name: string }
interface PA { value: [number, number] }

export interface ChartDef {
  t: string | ((x: Ctx) => string);
  s: string | ((x: Ctx) => string);
  /** Uses data that the filters don't reach (shown in the subtitle). */
  unfiltered?: boolean;
  h?: number;
  wide?: boolean;
  f?: (x: Ctx) => Opt | null;
  html?: (x: Ctx) => string;
}

// ---------- theme ----------
const css = (n: string): string => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const S = (i: number): string => css(`--s${i}`);
const STATUS_COLOR: Record<string, string> = {
  'Shipped / delivered': '--good', Pending: '--warn', Returned: '--ser', Cancelled: '--crit', Other: '--mut',
};
const MAIN_SG = STATUS_GROUPS.filter((g) => g !== 'Other');
const ML = MONTHS.map(mShort);

const tip = () => ({ backgroundColor: css('--card'), borderColor: css('--line'), textStyle: { color: css('--ink') } });
function base() {
  return {
    textStyle: { color: css('--ink'), fontFamily: 'system-ui, sans-serif' },
    animationDuration: 300,
    grid: { left: 8, right: 16, top: 30, bottom: 8, containLabel: true },
    tooltip: { trigger: 'axis', ...tip() },
    legend: { top: 0, left: 0, textStyle: { color: css('--mut') }, itemWidth: 12, itemHeight: 12 },
  };
}
function ax() {
  const line = css('--line');
  return {
    axisLine: { lineStyle: { color: line } },
    axisTick: { show: false },
    axisLabel: { color: css('--mut') },
    splitLine: { lineStyle: { color: line, opacity: 0.6 } },
  };
}
const lab = (f: (p: P) => string) => ({ show: true, position: 'top', color: css('--ink'), formatter: f });
const pctAxis = (v: number) => `${(v * 100).toFixed(0)}%`;
const valY = (fmt: (v: number) => string, extra: Record<string, unknown> = {}) =>
  ({ type: 'value', ...ax(), ...extra, axisLabel: { color: css('--mut'), formatter: fmt } });
const catAxis = (data: string[], extra: Record<string, unknown> = {}) => ({ type: 'category', data, ...ax(), ...extra });
const twin = (t1: string, t2: string) => ({
  grid: [
    { left: 8, right: '54%', top: 30, bottom: 8, containLabel: true },
    { left: '54%', right: 8, top: 30, bottom: 8, containLabel: true },
  ],
  title: [
    { text: t1, left: 8, top: 0, textStyle: { fontSize: 13, color: css('--mut') } },
    { text: t2, left: '54%', top: 0, textStyle: { fontSize: 13, color: css('--mut') } },
  ],
});
const twoLine = (v: string) => v.replace(' / ', '/\n');

// ---------- helpers ----------
const inMonth = (rs: CubeRow[], m: string) => rs.filter((r) => r.m === m);
const dimLabel = (k: string, v: unknown): string =>
  k === 'promo' ? (v ? 'With promo' : 'No promo') : k === 'b2b' ? (v ? 'B2B' : 'B2C') : String(v);
const DIMS: [string, keyof CubeRow][] = [['Category', 'c'], ['Fulfilment', 'f'], ['Promotion', 'promo'], ['Customer', 'b2b']];
const cm = (x: Ctx) => mShort(x.s.cm);
const bm = (x: Ctx) => mShort(x.s.bm);
const table = (head: string[], rows: string[], numFrom = 1) =>
  `<table><thead><tr>${head.map((h, i) => `<th${i >= numFrom ? ' class="n"' : ''}>${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>`;
const arrowPct = (d: number) => `${d >= 0 ? '↑' : '↓'} ${Math.abs(d * 100).toFixed(1)}%`;

function catRevenue(x: Ctx) {
  return CATEGORIES.map((c) => {
    const y = x.rs.filter((r) => r.c === c && isRevenue(r));
    return { c, cur: sum(inMonth(y, x.s.cm), (r) => r.r), base: sum(inMonth(y, x.s.bm), (r) => r.r) };
  });
}

// ---------- registry ----------
export const CHARTS: Record<string, ChartDef> = {
  rev: {
    t: 'Revenue by month', s: (x) => `${cm(x)} and ${bm(x)} highlighted`,
    f: (x) => {
      const R = x.series.revenue, c = R[x.ci] ?? 0, p = R[x.bi] ?? 0;
      return {
        ...base(), legend: { show: false }, tooltip: { ...base().tooltip, valueFormatter: money },
        xAxis: catAxis(ML), yAxis: valY((v) => money(v)),
        series: [{
          type: 'bar', barMaxWidth: 56,
          data: R.map((v, i) => ({ value: v, itemStyle: { color: S(1), opacity: i === x.ci || i === x.bi ? 1 : 0.35, borderRadius: [4, 4, 0, 0] } })),
          label: lab((q) => money(q.value) + (q.dataIndex === x.ci && p ? ` (${signed(c / p - 1, (n) => pct(n, 0))})` : '')),
        }],
      };
    },
  },
  bridge: {
    t: 'What moved revenue', s: (x) => `${bm(x)} → ${cm(x)}: more or fewer orders (volume) vs bigger or smaller orders (AOV)`,
    f: (x) => {
      const R = x.series.revenue, O = x.series.orders, A = x.series.aov, { ci, bi } = x;
      const rb = R[bi] ?? 0, rc = R[ci] ?? 0, ob = O[bi] ?? 0, oc = O[ci] ?? 0, ab = A[bi] ?? 0, ac = A[ci] ?? 0;
      if (!rb && !rc) return null;
      const oe = (oc - ob) * ab, ae = (ac - ab) * oc, steps = [rb, oe, ae, rc];
      const names = [bm(x), 'Order volume', 'Order size', cm(x)];
      let run = rb;
      const hidden = [0], vis = [rb], col = [S(1)];
      for (const d of [oe, ae]) {
        hidden.push(d < 0 ? run + d : run); vis.push(Math.abs(d)); col.push(d < 0 ? css('--crit') : css('--good')); run += d;
      }
      hidden.push(0); vis.push(rc); col.push(S(1));
      const low = Math.min(rb, rc, rb + oe);
      const mag = 10 ** Math.max(0, Math.floor(Math.log10(Math.max(low, 1))));
      const floor = Math.floor((low * 0.8) / mag) * mag;
      const fm = (i: number) => { const v = steps[i] ?? 0; return i % 3 ? signed(v, (n) => money(n)) : money(v); };
      return {
        ...base(), legend: { show: false },
        tooltip: { trigger: 'item', ...tip(), formatter: (q: P) => `${esc(names[q.dataIndex])}: ${fm(q.dataIndex)}` },
        xAxis: catAxis(names, { axisLabel: { color: css('--mut'), interval: 0, formatter: (v: string) => v.replace(' ', '\n') } }),
        yAxis: valY((v) => money(v), { min: floor }),
        series: [
          { type: 'bar', stack: 'w', data: hidden, itemStyle: { color: 'transparent' }, silent: true, tooltip: { show: false } },
          { type: 'bar', stack: 'w', barMaxWidth: 56, data: vis.map((v, i) => ({ value: v, itemStyle: { color: col[i], borderRadius: 4 } })), label: lab((q) => fm(q.dataIndex)) },
        ],
      };
    },
  },
  daily: {
    t: 'Daily revenue with 7-day average', s: (x) => `${cm(x)} shaded darker, ${bm(x)} lighter`,
    f: (x) => {
      if (!x.days.length) return null;
      const dates = [...new Set(x.days.map((d) => d.d))].sort();
      const byDay = new Map<string, number>();
      x.days.forEach((d) => byDay.set(d.d, (byDay.get(d.d) ?? 0) + d.r));
      const dv = dates.map((d) => byDay.get(d) ?? 0);
      const ma = dv.map((_, i) => (i < 6 ? null : dv.slice(i - 6, i + 1).reduce((a, v) => a + v, 0) / 7));
      const area = (m: string) => {
        const xs = dates.filter((d) => x.days.some((r) => r.d === d && r.m === m));
        if (!xs.length) return null;
        return [{ xAxis: (xs[0] ?? '').slice(5), itemStyle: { color: css('--acc'), opacity: m === x.s.cm ? 0.14 : 0.06 } }, { xAxis: (xs[xs.length - 1] ?? '').slice(5) }];
      };
      return {
        ...base(), tooltip: { ...base().tooltip, valueFormatter: (v: number | null) => (v == null ? '–' : money(v)) },
        xAxis: catAxis(dates.map((d) => d.slice(5))), yAxis: valY((v) => money(v)),
        series: [
          { name: 'Daily', type: 'bar', data: dv, itemStyle: { color: S(1), opacity: 0.4 }, markArea: { silent: true, data: [area(x.s.bm), area(x.s.cm)].filter(Boolean) } },
          { name: '7-day average', type: 'line', data: ma, showSymbol: false, lineStyle: { width: 2, color: S(2) }, itemStyle: { color: S(2) } },
        ],
      };
    },
  },
  oa: {
    t: 'Orders and AOV by month', s: 'Two small charts, each on its own scale',
    f: (x) => ({
      ...base(), legend: { show: false }, ...twin('Orders', 'AOV'),
      xAxis: [0, 1].map((g) => catAxis(ML, { gridIndex: g })),
      yAxis: [
        { type: 'value', gridIndex: 0, ...ax() },
        { type: 'value', gridIndex: 1, ...ax(), min: (v: { min: number }) => Math.floor(v.min * 0.95), axisLabel: { color: css('--mut'), formatter: (v: number) => `$${v}` } },
      ],
      series: [
        { type: 'bar', data: x.series.orders, xAxisIndex: 0, yAxisIndex: 0, barMaxWidth: 40, itemStyle: { color: S(1), borderRadius: [4, 4, 0, 0] }, label: lab((q) => `${(q.value / 1e3).toFixed(1)}K`) },
        { type: 'bar', data: x.series.aov.map((a) => Math.round(a)), xAxisIndex: 1, yAxisIndex: 1, barMaxWidth: 40, itemStyle: { color: S(3), borderRadius: [4, 4, 0, 0] }, label: lab((q) => `$${q.value}`) },
      ],
    }),
  },
  cattrend: {
    t: 'Top 4 categories, revenue by month', s: 'Where the overall trend comes from',
    f: (x) => {
      const cs = CATEGORIES.map((c) => ({ c, v: MONTHS.map((m) => revenue(x.rs.filter((r) => r.c === c && r.m === m))) }))
        .map((c) => ({ ...c, t: c.v.reduce((a, b) => a + b, 0) })).filter((c) => c.t > 0).sort((a, b) => b.t - a.t).slice(0, 4);
      if (!cs.length) return null;
      return {
        ...base(), tooltip: { ...base().tooltip, valueFormatter: money }, grid: { ...base().grid, right: 110 },
        xAxis: catAxis(ML, { boundaryGap: false }), yAxis: valY((v) => money(v)),
        series: cs.map((c, i) => ({ name: c.c, type: 'line', data: c.v, symbolSize: 8, lineStyle: { width: 2 }, itemStyle: { color: S(i + 1) }, endLabel: { show: true, color: css('--ink'), formatter: (q: P) => q.seriesName } })),
      };
    },
  },
  weekday: {
    t: 'Average revenue by weekday', s: 'All months. The best day is highlighted.',
    f: (x) => {
      if (!x.days.length) return null;
      const W = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
      const byDay = new Map<string, number>();
      x.days.forEach((d) => byDay.set(d.d, (byDay.get(d.d) ?? 0) + d.r));
      const acc = W.map(() => [0, 0] as [number, number]);
      byDay.forEach((r, d) => { const a = acc[(new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7]; if (a) { a[0] += r; a[1] += 1; } });
      const v = acc.map(([t, n]) => (n ? t / n : 0)), mx = Math.max(...v);
      return {
        ...base(), legend: { show: false }, tooltip: { ...base().tooltip, valueFormatter: money },
        xAxis: catAxis(W), yAxis: valY((n) => money(n)),
        series: [{ type: 'bar', barMaxWidth: 40, data: v.map((a) => ({ value: a, itemStyle: { color: a === mx ? S(1) : css('--mut'), borderRadius: [4, 4, 0, 0] } })), label: lab((q) => money(q.value)) }],
      };
    },
  },
  mix: {
    t: 'Order status mix by month', s: 'Share of orders in each status',
    f: (x) => ({
      ...base(), grid: { ...base().grid, top: 56 }, tooltip: { ...base().tooltip, valueFormatter: (v: number) => pct(v) },
      xAxis: catAxis(ML), yAxis: valY(pctAxis, { max: 1 }),
      series: STATUS_GROUPS.map((g) => ({
        name: g, type: 'bar', stack: 'm', barMaxWidth: 56,
        data: MONTHS.map((m, i) => { const n = x.allOrders[i] ?? 0; return n ? orders(x.rs.filter((r) => r.m === m && r.sg === g)) / n : 0; }),
        itemStyle: { color: css(STATUS_COLOR[g] ?? '--mut'), borderColor: css('--card'), borderWidth: 1 },
      })),
    }),
  },
  catc: {
    t: (x) => `Cancellation rate by category, ${cm(x)}`, s: 'Categories with 50+ orders. Dashed line = overall rate. Red = 10% or more above it.',
    f: (x) => {
      const rs = inMonth(x.rs, x.s.cm), ov = rateOf(rs, 'Cancelled');
      const cs = CATEGORIES.map((c) => { const y = rs.filter((r) => r.c === c); return { c, n: orders(y), r: rateOf(y, 'Cancelled') }; })
        .filter((y) => y.n >= 50).sort((a, b) => b.r - a.r);
      if (!cs.length) return null;
      return {
        ...base(), legend: { show: false }, tooltip: { ...base().tooltip, valueFormatter: (v: number) => pct(v) }, grid: { ...base().grid, right: 60 },
        xAxis: valY(pctAxis), yAxis: catAxis(cs.map((y) => y.c), { inverse: true }),
        series: [{
          type: 'bar', barMaxWidth: 18,
          data: cs.map((y) => ({ value: y.r, itemStyle: { color: y.r > ov * 1.1 ? css('--crit') : S(1), borderRadius: [0, 4, 4, 0] } })),
          label: { show: true, position: 'right', color: css('--ink'), formatter: (q: P) => pct(q.value) },
          markLine: { symbol: 'none', data: [{ xAxis: ov }], lineStyle: { color: css('--mut'), type: 'dashed' }, label: { formatter: `Overall ${pct(ov)}`, color: css('--mut'), position: 'insideEndTop' } },
        }],
      };
    },
  },
  heat: {
    t: 'Cancellation rate by category and size', s: 'All months, cells with 200+ lines. Darker = more cancelled.', unfiltered: true, h: 320,
    f: () => {
      if (!CATSIZE.length) return null;
      const cats = [...new Set(CATSIZE.map((y) => y.c))];
      const order = ['XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL', '4XL', '5XL', '6XL', 'Free'];
      const sizes = [...order.filter((s) => CATSIZE.some((y) => y.s === s)), ...[...new Set(CATSIZE.map((y) => y.s))].filter((s) => !order.includes(s))];
      const rates = CATSIZE.map((y) => y.x / y.n);
      return {
        ...base(), legend: { show: false },
        tooltip: { trigger: 'item', ...tip(), formatter: (q: PV) => `${esc(cats[q.value[1]])}, ${esc(sizes[q.value[0]])}: ${pct(q.value[2])} cancelled` },
        grid: { ...base().grid, bottom: 50 }, xAxis: catAxis(sizes), yAxis: catAxis(cats),
        visualMap: {
          min: Math.floor(Math.min(...rates) * 100) / 100, max: Math.ceil(Math.max(...rates) * 100) / 100,
          orient: 'horizontal', left: 'center', bottom: 0, itemHeight: 120, textStyle: { color: css('--mut') }, text: ['More cancelled', 'Fewer'],
          formatter: (v: number) => pct(v, 0), inRange: { color: ['#cce3fd', '#6aabf1', '#2370cd', '#0e3d7e'] },
        },
        series: [{ type: 'heatmap', data: CATSIZE.map((y) => [sizes.indexOf(y.s), cats.indexOf(y.c), y.x / y.n]), itemStyle: { borderColor: css('--card'), borderWidth: 2, borderRadius: 3 } }],
      };
    },
  },
  lostcat: {
    t: (x) => `Revenue lost by category, ${cm(x)}`, s: 'Value of cancelled and returned lines',
    f: (x) => {
      const rs = inMonth(x.rs, x.s.cm);
      const cs = CATEGORIES.map((c) => ({ c, a: sum(rs.filter((r) => r.c === c && r.sg === 'Cancelled'), (r) => r.r), z: sum(rs.filter((r) => r.c === c && r.sg === 'Returned'), (r) => r.r) }))
        .filter((y) => y.a + y.z > 0).sort((p, q) => q.a + q.z - (p.a + p.z));
      if (!cs.length) return null;
      return {
        ...base(), grid: { ...base().grid, top: 40 }, tooltip: { ...base().tooltip, valueFormatter: money },
        xAxis: valY((v) => money(v)), yAxis: catAxis(cs.map((y) => y.c), { inverse: true }),
        series: ([['Cancelled', 'a', '--crit'], ['Returned', 'z', '--ser']] as const).map(([n, k, c]) => ({
          name: n, type: 'bar', stack: 'l', barMaxWidth: 18, data: cs.map((y) => y[k]), itemStyle: { color: css(c), borderColor: css('--card'), borderWidth: 1 },
        })),
      };
    },
  },
  ful: {
    t: (x) => `Outcome rates by channel, ${cm(x)}`, s: 'Share of each channel’s orders',
    f: (x) => {
      const rs = inMonth(x.rs, x.s.cm);
      const chans = CHANNELS.filter((f) => rs.some((r) => r.f === f));
      if (!chans.length) return null;
      return {
        ...base(), tooltip: { ...base().tooltip, valueFormatter: (v: number) => pct(v) },
        xAxis: catAxis(MAIN_SG, { axisLabel: { color: css('--mut'), interval: 0, formatter: twoLine } }), yAxis: valY(pctAxis),
        series: chans.map((f, i) => { const y = rs.filter((r) => r.f === f); return { name: f, type: 'bar', barMaxWidth: 28, barGap: '10%', itemStyle: { color: S(i + 1), borderRadius: [4, 4, 0, 0] }, data: MAIN_SG.map((g) => rateOf(y, g)) }; }),
      };
    },
  },
  pend: {
    t: 'Orders stuck in Pending', s: 'Share of each month’s orders, by channel. Lower is better.',
    f: (x) => {
      const chans = CHANNELS.filter((f) => x.rs.some((r) => r.f === f));
      return {
        ...base(), tooltip: { ...base().tooltip, valueFormatter: (v: number) => pct(v) }, grid: { ...base().grid, right: 60 },
        xAxis: catAxis(ML), yAxis: valY(pctAxis),
        series: chans.map((f, i) => ({
          name: f, type: 'line', symbolSize: 8, lineStyle: { width: 2 }, itemStyle: { color: S(i + 1) },
          endLabel: { show: true, color: css('--ink'), formatter: (q: P) => pct(q.value) },
          data: MONTHS.map((m) => rateOf(x.rs.filter((r) => r.f === f && r.m === m), 'Pending')),
        })),
      };
    },
  },
  sankey: {
    t: (x) => `Order flow from channel to status, ${cm(x)}`, s: 'Width = number of orders', h: 300,
    f: (x) => {
      const rs = inMonth(x.rs, x.s.cm), links: { source: string; target: string; value: number }[] = [];
      CHANNELS.forEach((f) => STATUS_GROUPS.forEach((g) => { const v = orders(rs.filter((r) => r.f === f && r.sg === g)); if (v) links.push({ source: f, target: g, value: v }); }));
      if (!links.length) return null;
      const used = new Set(links.flatMap((l) => [l.source, l.target]));
      return {
        ...base(), legend: { show: false }, tooltip: { trigger: 'item', ...tip() },
        series: [{
          type: 'sankey', left: 8, right: 140, top: 10, bottom: 10, nodeWidth: 12, nodeGap: 10, label: { color: css('--ink') }, lineStyle: { color: 'gradient', opacity: 0.35 },
          data: [...CHANNELS.map((f, i) => ({ name: f, itemStyle: { color: S(i + 1) } })), ...STATUS_GROUPS.map((g) => ({ name: g, itemStyle: { color: css(STATUS_COLOR[g] ?? '--mut') } }))].filter((n) => used.has(n.name)),
          links,
        }],
      };
    },
  },
  cat: {
    t: (x) => `Revenue by category, ${cm(x)}`, s: (x) => `With the change vs ${bm(x)}`,
    f: (x) => {
      const cs = catRevenue(x).filter((y) => y.cur > 0).sort((a, b) => b.cur - a.cur);
      if (!cs.length) return null;
      return {
        ...base(), legend: { show: false }, grid: { ...base().grid, right: 120 }, tooltip: { ...base().tooltip, valueFormatter: money },
        xAxis: valY((v) => money(v)), yAxis: catAxis(cs.map((y) => y.c), { inverse: true }),
        series: [{
          type: 'bar', barMaxWidth: 18, data: cs.map((y) => y.cur), itemStyle: { color: S(1), borderRadius: [0, 4, 4, 0] },
          label: { show: true, position: 'right', color: css('--ink'), formatter: (q: P) => { const y = cs[q.dataIndex]; if (!y) return ''; return `${money(y.cur)}  ${y.base ? arrowPct(y.cur / y.base - 1) : 'new'}`; } },
        }],
      };
    },
  },
  catdelta: {
    t: 'Revenue change by category', s: (x) => `${cm(x)} minus ${bm(x)}. Bars to the left lost revenue.`,
    f: (x) => {
      const cs = catRevenue(x).map((y) => ({ c: y.c, d: y.cur - y.base })).filter((y) => y.d).sort((a, b) => a.d - b.d);
      if (!cs.length) return null;
      return {
        ...base(), legend: { show: false }, grid: { ...base().grid, right: 70 }, tooltip: { ...base().tooltip, valueFormatter: money },
        xAxis: valY((v) => money(v)), yAxis: catAxis(cs.map((y) => y.c)),
        series: [{
          type: 'bar', barMaxWidth: 18, data: cs.map((y) => ({ value: y.d, itemStyle: { color: y.d < 0 ? css('--crit') : css('--good'), borderRadius: 4 } })),
          label: { show: true, position: 'right', color: css('--ink'), formatter: (q: P) => signed(q.value, (n) => money(n)) },
        }],
      };
    },
  },
  promo: {
    t: (x) => `Promotions: share of orders and AOV, ${cm(x)}`, s: 'Correlation, not proven lift',
    f: (x) => {
      const pv = [true, false].map((p) => { const y = inMonth(x.rs, x.s.cm).filter((r) => r.promo === p && isRevenue(r)), o = orders(y); return { o, a: o ? sum(y, (r) => r.r) / o : 0 }; });
      const tot = pv.reduce((a, y) => a + y.o, 0);
      if (!tot) return null;
      return {
        ...base(), legend: { show: false }, ...twin('Share of orders', 'AOV'),
        xAxis: [0, 1].map((g) => catAxis(['Promo', 'No promo'], { gridIndex: g })),
        yAxis: [
          { type: 'value', gridIndex: 0, max: 1, ...ax(), axisLabel: { color: css('--mut'), formatter: pctAxis } },
          { type: 'value', gridIndex: 1, ...ax(), axisLabel: { color: css('--mut'), formatter: (v: number) => `$${v}` } },
        ],
        series: [
          { type: 'bar', xAxisIndex: 0, yAxisIndex: 0, barMaxWidth: 40, data: pv.map((y) => y.o / tot), itemStyle: { color: S(1), borderRadius: [4, 4, 0, 0] }, label: lab((q) => pct(q.value)) },
          { type: 'bar', xAxisIndex: 1, yAxisIndex: 1, barMaxWidth: 40, data: pv.map((y) => Math.round(y.a)), itemStyle: { color: S(3), borderRadius: [4, 4, 0, 0] }, label: lab((q) => `$${q.value}`) },
        ],
      };
    },
  },
  b2b: {
    t: (x) => `B2B vs B2C, ${cm(x)}`, s: 'B2B is under 1% of orders',
    f: (x) => {
      const bv = [true, false].map((p) => {
        const y = inMonth(x.rs, x.s.cm).filter((r) => r.b2b === p), ny = y.filter(isRevenue), no = orders(ny);
        return { n: orders(y), a: no ? sum(ny, (r) => r.r) / no : 0, c: rateOf(y, 'Cancelled') };
      });
      if (!bv.some((y) => y.n)) return null;
      return {
        ...base(), legend: { show: false }, ...twin('AOV', 'Cancellation rate'),
        xAxis: [0, 1].map((g) => catAxis(['B2B', 'B2C'], { gridIndex: g })),
        yAxis: [
          { type: 'value', gridIndex: 0, ...ax(), axisLabel: { color: css('--mut'), formatter: (v: number) => `$${v}` } },
          { type: 'value', gridIndex: 1, ...ax(), axisLabel: { color: css('--mut'), formatter: pctAxis } },
        ],
        series: [
          { type: 'bar', xAxisIndex: 0, yAxisIndex: 0, barMaxWidth: 40, data: bv.map((y) => Math.round(y.a)), itemStyle: { color: S(1), borderRadius: [4, 4, 0, 0] }, label: lab((q) => `$${q.value}`) },
          { type: 'bar', xAxisIndex: 1, yAxisIndex: 1, barMaxWidth: 40, data: bv.map((y) => y.c), itemStyle: { color: S(3), borderRadius: [4, 4, 0, 0] }, label: lab((q) => pct(q.value)) },
        ],
      };
    },
  },
  tree: {
    t: 'Revenue by category, all months', s: 'Area = revenue. The top three categories are coloured.',
    f: (x) => {
      const tm = CATEGORIES.map((c) => ({ name: c, value: revenue(x.rs.filter((r) => r.c === c)) })).filter((y) => y.value > 0).sort((a, b) => b.value - a.value);
      if (!tm.length) return null;
      return {
        ...base(), legend: { show: false }, tooltip: { trigger: 'item', ...tip(), formatter: (q: P) => `${esc(q.name)}: ${money(q.value)}` },
        series: [{
          type: 'treemap', roam: false, nodeClick: false, breadcrumb: { show: false }, left: 0, right: 0, top: 0, bottom: 0,
          itemStyle: { borderColor: css('--card'), borderWidth: 2, gapWidth: 2 }, label: { formatter: (q: P) => `${q.name}\n${money(q.value)}`, color: '#fff' },
          data: tm.map((y, i) => ({ ...y, itemStyle: { color: i < 3 ? S(i + 1) : css('--mut') } })),
        }],
      };
    },
  },
  pareto: {
    t: 'SKU concentration (Pareto)', s: 'Share of revenue from the top x% of SKUs, all months', unfiltered: true,
    f: () => {
      const p = PARETO.pts, at = p.find((q) => q[0] >= 0.2);
      if (!p.length) return null;
      return {
        ...base(), legend: { show: false },
        tooltip: { ...base().tooltip, formatter: (a: PA[]) => { const v = a[0]?.value ?? [0, 0]; return `Top ${pct(v[0], 0)} of ${int(PARETO.n)} SKUs: ${pct(v[1])} of revenue`; } },
        xAxis: { type: 'value', max: 1, ...ax(), axisLabel: { color: css('--mut'), formatter: pctAxis } }, yAxis: valY(pctAxis, { max: 1 }),
        series: [{
          type: 'line', data: p, showSymbol: false, lineStyle: { width: 2, color: S(1) }, areaStyle: { color: S(1), opacity: 0.12 },
          markPoint: at ? { symbol: 'circle', symbolSize: 10, itemStyle: { color: S(2) }, data: [{ coord: at, value: `Top 20% → ${pct(at[1], 0)}` }], label: { position: 'right', color: css('--ink'), formatter: (q: P) => String(q.value) } } : undefined,
        }],
      };
    },
  },
  sku: {
    t: (x) => `Top 15 SKUs by revenue, ${cm(x)}`, s: (x) => `With the change vs ${bm(x)}`, unfiltered: true, wide: true,
    html: (x) => {
      const top = [...SKUS].sort((a, b) => (b.m[x.ci] ?? 0) - (a.m[x.ci] ?? 0)).slice(0, 15).filter((s) => (s.m[x.ci] ?? 0) > 0);
      if (!top.length) return '<div class="empty">No SKU sold in this month.</div>';
      return table(['SKU', 'Category', ...MONTHS.map(mShort), `${cm(x)} vs ${bm(x)}`], top.map((s) => {
        const c = s.m[x.ci] ?? 0, p = s.m[x.bi] ?? 0, d = p ? c / p - 1 : 0;
        return `<tr><td>${esc(s.k)}</td><td>${esc(s.c)}</td>${s.m.map((v) => `<td class="n">${money(v)}</td>`).join('')}`
          + `<td class="n ${p ? (d >= 0 ? 'up' : 'dn') : ''}">${p ? arrowPct(d) : 'new'}</td></tr>`;
      }), 2);
    },
  },
  variance: { t: 'Variance table', s: 'Every headline metric', wide: true, html: (x) => varianceTable(x, VARIANCE_ALL) },
  v_track: { t: 'Variance: on-track metrics', s: (x) => `${cm(x)} vs ${bm(x)}`, wide: true, html: (x) => varianceTable(x, ['revenue', 'revenue_7d', 'orders', 'aov', 'units']) },
  v_loss: { t: 'Variance: loss metrics', s: (x) => `${cm(x)} vs ${bm(x)}`, wide: true, html: (x) => varianceTable(x, ['cancellation_rate', 'return_rate', 'revenue_lost']) },
  mixcmp: {
    t: (x) => `Status mix, ${bm(x)} vs ${cm(x)}`, s: 'Share of orders in each status',
    f: (x) => ({
      ...base(), grid: { ...base().grid, top: 40 }, tooltip: { ...base().tooltip, valueFormatter: (v: number) => pct(v) },
      xAxis: catAxis(MAIN_SG, { axisLabel: { color: css('--mut'), interval: 0, formatter: twoLine } }), yAxis: valY(pctAxis),
      series: ([[x.s.bm, css('--mut')], [x.s.cm, S(1)]] as const).map(([m, c]) => ({
        name: mShort(m), type: 'bar', barMaxWidth: 28, barGap: '10%', itemStyle: { color: c, borderRadius: [4, 4, 0, 0] },
        label: { show: true, position: 'top', color: css('--ink'), fontSize: 11, formatter: (q: P) => pct(q.value) },
        data: MAIN_SG.map((g) => rateOf(inMonth(x.rs, m), g)),
      })),
    }),
  },
  catccmp: {
    t: (x) => `Cancellation rate by category, ${bm(x)} vs ${cm(x)}`, s: 'Categories with 50+ orders in both months, biggest rise first', h: 320,
    f: (x) => {
      const rate = (c: string, m: string) => { const y = x.rs.filter((r) => r.c === c && r.m === m); return { n: orders(y), r: rateOf(y, 'Cancelled') }; };
      const cs = CATEGORIES.map((c) => ({ c, b: rate(c, x.s.bm), k: rate(c, x.s.cm) })).filter((y) => y.b.n >= 50 && y.k.n >= 50)
        .sort((p, q) => q.k.r - q.b.r - (p.k.r - p.b.r));
      if (!cs.length) return null;
      return {
        ...base(), grid: { ...base().grid, right: 20 }, tooltip: { ...base().tooltip, valueFormatter: (v: number) => pct(v) },
        xAxis: valY(pctAxis), yAxis: catAxis(cs.map((y) => y.c), { inverse: true }),
        series: ([[bm(x), 'b', css('--mut')], [cm(x), 'k', S(1)]] as const).map(([n, k, c]) => ({
          name: n, type: 'bar', barMaxWidth: 12, barGap: '15%', data: cs.map((y) => y[k].r), itemStyle: { color: c, borderRadius: [0, 4, 4, 0] },
        })),
      };
    },
  },
  fulcmp: {
    t: (x) => `Channel scorecard, ${bm(x)} vs ${cm(x)}`, s: 'Share of each channel’s orders. Changes in percentage points.', wide: true,
    html: (x) => {
      const rows: string[] = [];
      CHANNELS.forEach((f) => ([['Cancelled', true], ['Returned', true], ['Pending', true], ['Shipped / delivered', false]] as const).forEach(([g, lowerBetter]) => {
        const b = x.rs.filter((r) => r.f === f && r.m === x.s.bm), c = x.rs.filter((r) => r.f === f && r.m === x.s.cm);
        if (!orders(b) || !orders(c)) return;
        const p = rateOf(b, g), k = rateOf(c, g), d = k - p, good = lowerBetter ? d < 0 : d > 0;
        rows.push(`<tr><td>${esc(f)}</td><td>${esc(g)}</td><td class="n">${pct(p)}</td><td class="n"><b>${pct(k)}</b></td>`
          + `<td class="n ${Math.abs(d) < 0.0005 ? '' : good ? 'up' : 'dn'}">${d >= 0 ? '+' : '−'}${pts(d)}</td></tr>`);
      }));
      return rows.length ? table(['Channel', 'Outcome', bm(x), cm(x), 'Change'], rows, 2) : EMPTY;
    },
  },
  fulccmp: {
    t: (x) => `Cancellation rate by channel, ${bm(x)} vs ${cm(x)}`, s: 'Lower is better',
    f: (x) => {
      const chans = CHANNELS.filter((f) => x.rs.some((r) => r.f === f));
      if (!chans.length) return null;
      return {
        ...base(), grid: { ...base().grid, top: 40 }, tooltip: { ...base().tooltip, valueFormatter: (v: number) => pct(v) },
        xAxis: catAxis(chans), yAxis: valY(pctAxis),
        series: ([[x.s.bm, css('--mut')], [x.s.cm, S(1)]] as const).map(([m, c]) => ({
          name: mShort(m), type: 'bar', barMaxWidth: 36, barGap: '10%', itemStyle: { color: c, borderRadius: [4, 4, 0, 0] }, label: lab((q) => pct(q.value)),
          data: chans.map((f) => rateOf(x.rs.filter((r) => r.f === f && r.m === m), 'Cancelled')),
        })),
      };
    },
  },
  segcmp: {
    t: (x) => `Segments, ${bm(x)} vs ${cm(x)}`, s: 'Revenue and AOV by promotion and customer type', wide: true,
    html: (x) => {
      const seg: [string, (r: CubeRow) => boolean][] = [['With promo', (r) => r.promo], ['No promo', (r) => !r.promo], ['B2B', (r) => r.b2b], ['B2C', (r) => !r.b2b]];
      const v = (fn: (r: CubeRow) => boolean, m: string) => { const y = x.rs.filter((r) => r.m === m && fn(r) && isRevenue(r)), o = orders(y), rv = sum(y, (r) => r.r); return [rv, o ? rv / o : 0] as const; };
      const rows = seg.map(([l, fn]) => {
        const p = v(fn, x.s.bm), c = v(fn, x.s.cm);
        if (!p[0] && !c[0]) return '';
        const d = p[0] ? c[0] / p[0] - 1 : 0, da = p[1] ? c[1] / p[1] - 1 : 0;
        return `<tr><td>${l}</td><td class="n">${money(p[0])}</td><td class="n"><b>${money(c[0])}</b></td><td class="n ${d >= 0 ? 'up' : 'dn'}">${arrowPct(d)}</td>`
          + `<td class="n">$${p[1].toFixed(0)} → $${c[1].toFixed(0)}</td><td class="n ${da >= 0 ? 'up' : 'dn'}">${arrowPct(da)}</td></tr>`;
      }).filter(Boolean);
      return rows.length ? table(['Segment', bm(x), cm(x), 'Revenue change', 'AOV', 'AOV change'], rows) : EMPTY;
    },
  },
  movers: {
    t: 'Top revenue movers across every segment', s: 'Which slices explain the change, largest first. Each row is one segment of one dimension.', wide: true,
    html: (x) => {
      const rev = x.rs.filter(isRevenue);
      const tot = sum(inMonth(rev, x.s.cm), (r) => r.r) - sum(inMonth(rev, x.s.bm), (r) => r.r);
      const rows: { dn: string; v: string; p: number; c: number; d: number }[] = [];
      DIMS.forEach(([dn, k]) => [...new Set(rev.map((r) => r[k]))].forEach((val) => {
        const y = rev.filter((r) => r[k] === val), c = sum(inMonth(y, x.s.cm), (r) => r.r), p = sum(inMonth(y, x.s.bm), (r) => r.r);
        rows.push({ dn, v: dimLabel(k, val), p, c, d: c - p });
      }));
      if (!rows.length) return EMPTY;
      rows.sort((a, b) => Math.abs(b.d) - Math.abs(a.d));
      return `<p class="mut sm">Total change: ${signed(tot, money)}. Shares can add to more than 100% because each dimension splits the same total.</p>`
        + table(['Dimension', 'Segment', bm(x), cm(x), 'Change', 'Share of total change'], rows.slice(0, 10).map((r) =>
          `<tr><td>${r.dn}</td><td>${esc(r.v)}</td><td class="n">${money(r.p)}</td><td class="n"><b>${money(r.c)}</b></td>`
          + `<td class="n ${r.d >= 0 ? 'up' : 'dn'}">${signed(r.d, money)}</td><td class="n">${tot ? `${((r.d / tot) * 100).toFixed(0)}%` : '–'}</td></tr>`), 2);
    },
  },
  cancmovers: {
    t: 'Cancellation-rate movers', s: 'Segments whose cancellation rate moved most (100+ orders in both months)', wide: true,
    html: (x) => {
      const rows: { dn: string; v: string; p: number; c: number; d: number }[] = [];
      DIMS.forEach(([dn, k]) => [...new Set(x.rs.map((r) => r[k]))].forEach((val) => {
        const y = x.rs.filter((r) => r[k] === val), b = inMonth(y, x.s.bm), c = inMonth(y, x.s.cm);
        if (orders(b) >= 100 && orders(c) >= 100) {
          const p = rateOf(b, 'Cancelled'), k2 = rateOf(c, 'Cancelled');
          rows.push({ dn, v: dimLabel(k, val), p, c: k2, d: k2 - p });
        }
      }));
      if (!rows.length) return '<div class="empty">No segment has enough orders in both months.</div>';
      rows.sort((a, b) => Math.abs(b.d) - Math.abs(a.d));
      return table(['Dimension', 'Segment', bm(x), cm(x), 'Change'], rows.slice(0, 8).map((r) =>
        `<tr><td>${r.dn}</td><td>${esc(r.v)}</td><td class="n">${pct(r.p)}</td><td class="n"><b>${pct(r.c)}</b></td>`
        + `<td class="n ${r.d <= 0 ? 'up' : 'dn'}">${r.d >= 0 ? '+' : '−'}${pts(r.d)}</td></tr>`), 2);
    },
  },
};

/** Charts that still draw when filters match nothing (they don't use the filtered cube). */
export const ALWAYS = new Set(Object.entries(CHARTS).filter(([, c]) => c.unfiltered).map(([k]) => k));
