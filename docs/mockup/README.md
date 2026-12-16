# Approved mockup (Session 3)

`index.html` is the layout CP approved on 2026-12-11, built from the real Q2 2022 file. It embeds only
aggregated numbers (no order lines). Open it in a browser; it loads ECharts from cdnjs.

- Layouts kept: **Ops Overview** (default) and **Analyst Explorer**.
- `prototype_aggregate.py` is the throwaway script that produced the mockup data and insights. Milestone 2
  rebuilds it properly in `etl/` (config-driven, validated, tested). Don't extend the prototype.
