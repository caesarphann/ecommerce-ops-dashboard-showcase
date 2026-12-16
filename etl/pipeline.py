"""The `run` stage: raw -> clean (validated) -> processed parquet -> published JSON.

Everything is built in memory first. If validation fails, nothing is written and the last good JSON
stays live.
"""
from __future__ import annotations

import json
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from . import aggregate, config, insights
from .clean import clean, read_raw

VERSION = "0.2.0"
LOCAL_DATA = config.ROOT / "data"            # gitignored scratch copy of raw/processed files
SIZE_BUDGET = 500_000                         # bytes, all published JSON together (docs/SPEC.md)


def build(raw_path: Path, source_label: str) -> tuple[Any, dict[str, Any]]:
    ds, m, rules = config.dataset(), config.metrics(), config.insights()
    raw = read_raw(raw_path)
    df, summary = clean(raw, ds)
    k = aggregate.kpis(df, m)
    files = {
        "kpis.json": k,
        "cube.json": aggregate.cube(df, ds),
        "daily.json": aggregate.daily(df, ds, m),
        "catsize.json": aggregate.catsize(df, ds, m),
        "skus.json": aggregate.skus(df, ds, m),
        "pareto.json": aggregate.pareto(df, ds, m),
        "insights.json": insights.all_pairs(df, rules, m, ds),
    }
    files["meta.json"] = {
        "dataset": ds["name"],
        "title": ds.get("title"),
        "source": source_label,
        "refreshedAt": datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "pipelineVersion": VERSION,
        "currency": ds["currency"],
        "dateRange": [d.strftime("%Y-%m-%d") for d in (df["order_date"].min(), df["order_date"].max())],
        "months": k["months"],
        "rows": summary,
        "validation": "passed",
        "metrics": {key: {f: v[f] for f in ("label", "definition", "format", "better")}
                    for key, v in m.items() if isinstance(v, dict) and "label" in v},
        "statusGroups": ds["status_groups"],
        "reconciliation": aggregate.reconciliation(raw, df, ds, m),
    }
    return df, files


def write_json(files: dict[str, Any], out_dir: Path) -> dict[str, int]:
    out_dir.mkdir(parents=True, exist_ok=True)
    sizes = {}
    for name, obj in files.items():
        text = json.dumps(obj, separators=(",", ":"), ensure_ascii=False)
        (out_dir / name).write_text(text + "\n", encoding="utf-8", newline="\n")  # same bytes on Windows
        sizes[name] = len(text.encode("utf-8")) + 1
    return sizes


def run(raw_path: Path, source_label: str, to_r2: bool, out_dir: Path | None = None) -> dict[str, Any]:
    ds = config.dataset()
    df, files = build(raw_path, source_label)

    parquet = LOCAL_DATA / "processed" / Path(ds["storage"]["processed"]).name
    parquet.parent.mkdir(parents=True, exist_ok=True)
    df.to_parquet(parquet, index=False)
    processed_at = str(parquet)
    if to_r2:
        from . import r2

        processed_at = r2.upload(parquet, ds["storage"]["processed"])

    sizes = write_json(files, out_dir or (config.ROOT / ds["publish_dir"]))
    return {"processed": processed_at, "sizes": sizes, "total_bytes": sum(sizes.values()),
            "over_budget": sum(sizes.values()) > SIZE_BUDGET, "meta": files["meta.json"]}
