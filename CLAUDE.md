# CLAUDE.md: how to work on this repo

This is **Project 1** of CP's portfolio: an AI-built e-commerce operations dashboard (Python ETL → Cloudflare R2 →
Astro + ECharts on Cloudflare Workers). The hub site lives in `caesarphann/portfolio-hub`; its CLAUDE.md and
DECISIONS.md apply here too unless this repo's DECISIONS.md says otherwise.

## Session protocol (mandatory, same as the hub)
1. **Start of every session, before any code or proposal:** read `STATE.md`, `DECISIONS.md` and this file.
   Give CP a quick recap with line references (`grep -n "^## \|^### " DECISIONS.md`).
2. **Name the session** "YYYY-MM-DD HH:MM PT · Session N: <purpose>". Sessions are numbered across the whole
   portfolio (the hub used 1–2; this repo starts at 3).
3. **One milestone per session** (milestones are in `docs/SPEC.md`). Say when it's done or the context is full.
4. **STATE.md** is overwritten at each milestone or handoff (five sections). **DECISIONS.md** is append-only.
5. Check DECISIONS.md here *and* in the hub before proposing anything.

## Rules
- **No data in git.** Raw and processed files live in R2. Only small aggregated JSON goes in `src/data/`.
- **Config, not code:** dataset columns, status groups, metric definitions and insight rules live in
  `datasets/*.yml` and `config/*.yml`. Adding a metric or rule should not need a code change in `etl/`.
- **Insights are rules, not an LLM.** Deterministic, tested, zero tokens at runtime.
- Naming: "Revenue" (never "net revenue"). Amounts show a `$` sign; the page makes no currency statement and names
  no source in the header (DECISIONS #25). The source is INR, unconverted; say so only in the README.
- KPI change chips: green **↑ improved** / red **↓ declined**, judged by whether the metric got better
  (for rates, lower is better). Rates change in **percentage points**. No triangles.
- Privacy (hub #5): keep `public/robots.txt`, `public/_headers` and the robots meta tag. No analytics.
- Don't use "Kaggle" in names, URLs or titles. Credit the source in README.
- Approved dependencies. Site: astro, echarts, typescript, @astrojs/check, @types/node, wrangler.
  Pipeline: pandas, pandera, pyarrow, openpyxl, boto3, PyYAML, pytest, ruff. Ask before adding anything.
- Every list/chart/table needs an explicit empty state ("No orders match these filters.").
- Every change ends with a short "what to test or verify" list for CP.

## Common commands
| Task | Command |
| --- | --- |
| Check config | `python -m etl check` |
| Run pipeline (Milestone 2) | `python -m etl run` |
| Tests / lint | `pytest -q` · `ruff check .` |
| Site dev / verify | `npm run dev` (http://localhost:4321/dashboards/ecommerce-ops-dashboard/live/) · `npm run verify` |
| Refresh the live data | `docs/REFRESH.md` (upload → `etl run` → push to `main`; Cloudflare deploys) |
