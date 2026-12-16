// Typed access to the published JSON in src/data/ (DECISIONS #10). Nothing here computes a metric;
// it only decodes the compact column format back into plain rows.
import cubeJson from '../data/cube.json';
import dailyJson from '../data/daily.json';
import kpisJson from '../data/kpis.json';
import metaJson from '../data/meta.json';
import insightsJson from '../data/insights.json';
import skusJson from '../data/skus.json';
import paretoJson from '../data/pareto.json';
import catsizeJson from '../data/catsize.json';

export interface CubeRow {
  m: string; c: string; f: string; b2b: boolean; promo: boolean; sl: string; sg: string;
  o: number; u: number; r: number;
}
export interface DayRow {
  d: string; m: string; c: string; f: string; b2b: boolean; promo: boolean; sl: string;
  r: number; o: number;
}
export type MetricKey =
  | 'revenue' | 'revenue_7d' | 'orders' | 'aov' | 'cancellation_rate' | 'return_rate' | 'units' | 'revenue_lost';
export interface MetricDef { label: string; definition: string; format: 'money' | 'integer' | 'rate'; better: 'higher' | 'lower' }
export interface Insight { rule: string; section: string; severity: string; headline: string; detail: string }
export interface InsightSet { headline: string; items: Insight[] }
export interface Sku { k: string; c: string; m: number[] }

interface Compact { dims: Record<string, readonly unknown[]>; cols: readonly string[]; rows: readonly (readonly number[])[] }

function decode<T>(t: Compact): T[] {
  return t.rows.map((row) => {
    const o: Record<string, unknown> = {};
    t.cols.forEach((col, i) => {
      const v = row[i] ?? 0;
      const dim = t.dims[col];
      o[col] = dim ? dim[v] : v;
    });
    return o as T;
  });
}

export const meta = metaJson;
export const MONTHS: string[] = [...metaJson.months];
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** "2022-06" -> "Jun" */
export const mShort = (m: string): string => MONTH_NAMES[Number(m.slice(5, 7)) - 1] ?? m;
/** "2022-06" -> "June" */
export const mLong = (m: string): string => MONTH_LONG[Number(m.slice(5, 7)) - 1] ?? m;

/** The month a date belongs to. Days before the first month are folded into it (Mar 31 -> April, DECISIONS #5). */
export function monthOf(d: string): string {
  const m = d.slice(0, 7);
  const first = MONTHS[0] ?? m;
  return m < first ? first : m;
}

export const CUBE: CubeRow[] = decode<CubeRow>(cubeJson as Compact);
export const DAILY: DayRow[] = decode<Omit<DayRow, 'm'>>(dailyJson as Compact).map((r) => ({ ...r, m: monthOf(r.d) }));
export const DATES: string[] = [...dailyJson.dims.d];
export const KPIS = kpisJson.byMonth as Record<string, Record<MetricKey | 'all_orders', number>>;
export const METRICS = metaJson.metrics as Record<MetricKey, MetricDef>;
export const INSIGHTS = insightsJson as Record<string, InsightSet>;
export const SKUS: Sku[] = skusJson.rows;
export const PARETO: { n: number; pts: [number, number][] } = paretoJson as { n: number; pts: [number, number][] };
export const CATSIZE: { c: string; s: string; n: number; x: number }[] = catsizeJson;

export const STATUS_GROUPS: string[] = Object.keys(metaJson.statusGroups);
/** Status groups that are not revenue (config/metrics.yml `revenue_excludes`). */
export const EXCLUDED = ['Cancelled', 'Returned'];
export const CATEGORIES: string[] = [...cubeJson.dims.c];
export const CHANNELS: string[] = [...cubeJson.dims.f];
export const SERVICE_LEVELS: string[] = [...cubeJson.dims.sl];

/** Last date with data in each month (the 7-day window ends here, as in etl/aggregate.py `last_days`). */
export const MONTH_END: Record<string, string> = {};
for (const d of DATES) {
  const m = monthOf(d);
  if (!MONTH_END[m] || d > (MONTH_END[m] ?? '')) MONTH_END[m] = d;
}
