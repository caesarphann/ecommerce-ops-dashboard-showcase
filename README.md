# E-commerce Operations Dashboard

An interactive operations dashboard for a VP of Operations, rebuilt from a Tableau original with Python and Claude Code.
It answers four questions: **Are we on track? Where are we losing revenue? Is fulfilment working? What drives growth?**

- **Pipeline:** Python 3 (pandas, pandera) reads raw files from Cloudflare R2, validates and cleans them, and publishes
  small aggregated JSON plus rule-generated insights.
- **Site:** Astro (static) + Apache ECharts, served by Cloudflare Workers static assets and optionally served under a portfolio site's path
  (`/dashboards/ecommerce-ops-dashboard/live/`) through a service binding.
- **Layouts:** *Ops Overview* (tabs: Executive insights, On track, Losing revenue, Fulfilment, Growth, MoM variance,
  each with a Trends / Comparison toggle) and *Analyst Explorer* (side filter rail, every chart in one grid).

Status: **Milestone 4 (Publish)**. To update the data, follow [`docs/REFRESH.md`](docs/REFRESH.md). See [`docs/SPEC.md`](docs/SPEC.md) for the full spec.

## Quick start

```bash
# Python pipeline
python3 -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env        # add your R2 keys
python -m etl check                         # validate the YAML config
python -m etl run --file path/to/report.xlsx --local   # try the pipeline without R2
python -m etl upload path/to/report.xlsx    # copy the raw file to R2 raw/ (never overwrites)
python -m etl run                           # newest raw file in R2 -> processed parquet in R2 -> src/data/*.json

# Site
npm ci
npm run dev                 # http://localhost:4321/dashboards/ecommerce-ops-dashboard/live/
```

## Repo layout

| Path | What |
| --- | --- |
| `datasets/ecommerce-ops.yml` | Source, licence, schema and refresh settings for the dataset |
| `config/metrics.yml` | One definition per metric (revenue, AOV, cancellation rate, …) |
| `config/insights.yml` | Rules for the generated insights |
| `etl/` | Pipeline: extract → clean → aggregate → insights → publish |
| `src/` | Astro site. `src/data/` holds the published JSON |
| `docs/` | Spec, the approved mockup, the revenue reconciliation and the refresh routine (`REFRESH.md`) |
| `CLAUDE.md`, `DECISIONS.md` | AI-assisted workflow rules and the log of design decisions |

## Data source and attribution

Amazon India sales report, Q2 2022 (public dataset, about 129K order lines).
Derived from a public Kaggle dataset; only small aggregated JSON is committed, not the raw rows. Source URL, author and licence: **TODO, confirm on the dataset's page before relying on this.**
Values are labelled USD for presentation; the source currency is INR and is not converted.
