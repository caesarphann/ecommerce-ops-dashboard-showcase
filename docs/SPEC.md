# E-commerce Operations Dashboard: spec v0.2

Session 3 · 2026-12-11 · Status: **approved direction** (mockup in `docs/mockup/`). Decisions are referenced as #n (this repo) and hub #n.

---

## Part 1: Product requirements

### Who it's for
- **In the story:** a VP of Operations who needs a read on the current state in under 30 seconds.
- **In reality:** hiring managers assessing CP for senior analyst and analytics manager roles. The page has to show judgment
  (what matters and why), not just charts.

### Core problem
The Tableau version took a full day, mostly on formatting; it weighted every chart equally and was easier to rebuild than to
update. This version is **code plus config**: one command refreshes it, the layout is reusable, and insights are generated.

### Page structure (#8)
**Ops Overview** (default layout). The filter bar (Compare month vs month, category, fulfilment, customer, promotion,
service level) sits above the tabs on every view.

| Tab | Trends view | Comparison view |
|---|---|---|
| **Executive insights** | Generated key insights beside the 6-tile scorecard; revenue by month; revenue bridge | — |
| **MoM variance** | Full insight list; variance table for every metric; top revenue movers by segment; cancellation-rate movers | — |
| **On track** | Revenue by month; orders and AOV; daily revenue with 7-day average; top-4 category trend; revenue by weekday | Variance (revenue, 7-day revenue, orders, AOV); bridge; revenue change by category |
| **Losing revenue** | Status mix; cancellation rate by category; revenue lost by category; category × size heatmap | Variance (cancellation, return rates); status mix side by side; cancellation rate by category, both months |
| **Fulfilment** | Outcome rates Amazon vs Merchant; orders stuck in Pending; channel → status Sankey | Channel scorecard (pts); cancellation rate by channel, both months; status mix side by side |
| **Growth** | Revenue by category with change; promotions; B2B vs B2C; treemap; SKU Pareto; top-15 SKUs | Revenue change by category; segment table (promo, B2B); top-15 SKUs; top movers |

**Analyst Explorer** (second layout): filters in a side rail, a compact KPI strip, every chart in one grid.

### Scorecard (#9)
Revenue · Revenue, last 7 days · Orders · AOV · Cancellation rate · Return-to-seller rate.
Each tile shows the selected month's value, a chip (green ↑ improved / red ↓ declined; rates in points) and the baseline value.

### User flows
1. **Visitor:** hub → Dashboards → this dashboard → Executive insights → a question tab → toggles Comparison → changes months.
2. **CP, refresh:** `python -m etl upload <file>` → `python -m etl run` → validation passes → JSON regenerated → commit → auto-deploy.
3. **CP, new project:** copy the template → new `datasets/<name>.yml` and metric/insight config → reuse pipeline and components.

### MVP scope
**In:** both layouts, all tabs and views above, filters, compare picker, insights for every month pair, dark and light themes,
phone layout, metric definitions on the page, R2-backed validated pipeline.
**Out (later):** live data, an LLM narrative, forecasting, week-over-week or custom date ranges (the daily grain is kept so this
is possible, #7), CSV export, and the states table (rejected).

---

## Part 2: Technical requirements

### Stack
Pipeline: Python 3.13, pandas, pandera, pyarrow, openpyxl, boto3, PyYAML; pytest, ruff.
Site: Astro 7 static, strict TypeScript, plain CSS (hub theme variables), Apache ECharts 5.6. Host: Workers static assets (hub #8).

### Data flow
```
CP's file ──etl upload──▶ R2 raw/ecommerce-ops/YYYY-MM-DD/<file>        (immutable)
                              │ extract → clean (pandera, datasets/ecommerce-ops.yml)
                              ▼
                          R2 processed/ecommerce-ops/orders.parquet      (typed, deduped, daily grain)
                              │ aggregate + insights (config/*.yml)
                              ▼
                     repo src/data/*.json  ──astro build──▶ Worker ──▶ browser (ECharts, client-side filters)
```
Validation failure stops the publish and leaves the last good JSON live (hub #11).

### Published data (`src/data/`, target under 500 KB in total)
- `cube.json`: month × category × fulfilment × B2B × promo × service level × status group → orders, units, revenue
- `daily.json`: date × (the same filter dimensions, Milestone 2) → revenue, orders. This feeds the 7-day tile and the daily chart.
- `catsize.json`, `skus.json` (top 15 by month), `pareto.json`
- `insights.json`: keyed `"<current>|<baseline>"`, each holding a list of {severity, headline, detail, section} plus a page headline
- `meta.json`: source, refreshed_at, row counts, validation summary, pipeline version

### Known data facts
128,975 lines (6 exact duplicates), 2022-03-31 to 2022-06-29. 7,795 null amounts (mostly cancellations, filled with 0).
Amazon orders never reach "Delivered". Service level mirrors fulfilment (Amazon 99% Expedited). B2B is 0.7% of lines.
Promotion "lift" is correlation only. **Reconciliation:** raw sum $78.6M vs Tableau $74.7M, explained in `docs/RECONCILIATION.md` (#11).

### Milestones and "done"
| # | Milestone | Done when |
|---|---|---|
| 1 | Foundation | Repo scaffolded; config, CI, CLAUDE.md, STATE.md, DECISIONS.md; CI green; CP approves the PR |
| 2 | ETL → R2 | `etl upload` and `etl run` work end to end against R2; pandera checks; tests for clean, aggregate and every insight rule; Tableau total matched or the gap documented |
| 3 | Dashboard | Both layouts and every tab and view render from `src/data/`; filters and compare picker work; empty states; dark and light; phone width; `npm run verify` passes |
| 4 | Publish | Live under the hub per #6; hub `projects.yml` entry set to live; one refresh run documented and tested |
