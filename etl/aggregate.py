"""Aggregate clean order lines into the small JSON files the site reads (src/data/).

Metric definitions come from config/metrics.yml; filter dimensions from the dataset YAML.
Large tables use a compact column format: {"dims": {key: [values]}, "cols": [...], "rows": [[...]]},
where each dimension is stored as an index into its value list.
"""
from __future__ import annotations

from typing import Any

import numpy as np
import pandas as pd


# ---------- metric primitives (shared with insights.py) ----------
def revenue_lines(df: pd.DataFrame, m: dict[str, Any]) -> pd.DataFrame:
    return df[~df["status_group"].isin(m["revenue_excludes"])]


def rate(df: pd.DataFrame, group: str) -> float:
    """Distinct orders with a line in `group` / all distinct orders."""
    n = df["order_id"].nunique()
    return float(df.loc[df["status_group"] == group, "order_id"].nunique() / n) if n else 0.0


def last_days(df: pd.DataFrame, days: int = 7) -> pd.DataFrame:
    if df.empty:
        return df
    end = df["order_date"].max()
    start = end - pd.to_timedelta(days - 1, unit="D")
    return df[df["order_date"] >= start]


def month_kpis(month_df: pd.DataFrame, m: dict[str, Any]) -> dict[str, float]:
    rev = revenue_lines(month_df, m)
    revenue = float(rev["amount"].sum())
    orders = int(rev["order_id"].nunique())
    lost = month_df[month_df["status_group"].isin(m["revenue_excludes"])]
    return {
        "revenue": round(revenue, 2),
        "revenue_7d": round(float(revenue_lines(last_days(month_df), m)["amount"].sum()), 2),
        "orders": orders,
        "aov": round(revenue / orders, 2) if orders else 0.0,
        "cancellation_rate": round(rate(month_df, m["cancellation_rate"]["status_group"]), 5),
        "return_rate": round(rate(month_df, m["return_rate"]["status_group"]), 5),
        "units": int(rev["qty"].sum()),
        "revenue_lost": round(float(lost["amount"].sum()), 2),
        "all_orders": int(month_df["order_id"].nunique()),
    }


def kpis(df: pd.DataFrame, m: dict[str, Any]) -> dict[str, Any]:
    months = sorted(df["month"].unique())
    return {"months": months, "byMonth": {mo: month_kpis(df[df["month"] == mo], m) for mo in months}}


# ---------- compact table encoding ----------
def _py(v: Any) -> Any:
    if isinstance(v, (np.bool_, bool)):
        return bool(v)
    if isinstance(v, np.integer):
        return int(v)
    if isinstance(v, np.floating):
        return float(v)
    return v


def encode(table: pd.DataFrame, dims: dict[str, str], measures: dict[str, str]) -> dict[str, Any]:
    """dims: short key -> column; measures: short key -> column."""
    values = {k: sorted(table[c].dropna().unique().tolist(), key=str) for k, c in dims.items()}
    codes = {k: {v: i for i, v in enumerate(vals)} for k, vals in values.items()}
    rows = []
    for rec in table.itertuples(index=False):
        r = rec._asdict()
        row = [codes[k][r[c]] for k, c in dims.items()]
        row += [_py(r[c]) for c in measures.values()]
        rows.append(row)
    return {
        "dims": {k: [_py(v) for v in vals] for k, vals in values.items()},
        "cols": list(dims) + list(measures),
        "rows": rows,
    }


def _filter_dims(ds: dict[str, Any]) -> dict[str, str]:
    return dict(ds["dimensions"])


# ---------- published tables ----------
def cube(df: pd.DataFrame, ds: dict[str, Any]) -> dict[str, Any]:
    """month x filter dimensions x status group -> distinct orders, units, amount."""
    dims = {"m": "month", **_filter_dims(ds), "sg": "status_group"}
    g = (
        df.groupby(list(dims.values()), observed=True)
        .agg(o=("order_id", "nunique"), u=("qty", "sum"), r=("amount", "sum"))
        .reset_index()
    )
    g["r"] = g["r"].round(0).astype(int)
    g["u"] = g["u"].astype(int)
    return encode(g, dims, {"o": "o", "u": "u", "r": "r"})


def daily(df: pd.DataFrame, ds: dict[str, Any], m: dict[str, Any]) -> dict[str, Any]:
    """date x filter dimensions -> revenue and distinct orders (revenue lines only)."""
    rev = revenue_lines(df, m).assign(d=lambda x: x["order_date"].dt.strftime("%Y-%m-%d"))
    dims = {"d": "d", **_filter_dims(ds)}
    g = (
        rev.groupby(list(dims.values()), observed=True)
        .agg(o=("order_id", "nunique"), r=("amount", "sum"))
        .reset_index()
    )
    g["r"] = g["r"].round(0).astype(int)
    return encode(g, dims, {"r": "r", "o": "o"})


def catsize(df: pd.DataFrame, ds: dict[str, Any], m: dict[str, Any]) -> list[dict[str, Any]]:
    """category x size -> lines, cancelled lines (heatmap), only cells with enough lines."""
    group = m["cancellation_rate"]["status_group"]
    g = (
        df.assign(x=df["status_group"] == group)
        .groupby(["category", "size"], observed=True)
        .agg(n=("x", "size"), x=("x", "sum"))
        .reset_index()
    )
    g = g[g["n"] >= ds["publish"]["catsize_min_lines"]]
    return [{"c": r.category, "s": r.size, "n": int(r.n), "x": int(r.x)} for r in g.itertuples()]


def skus(df: pd.DataFrame, ds: dict[str, Any], m: dict[str, Any]) -> dict[str, Any]:
    """Top-N SKUs by revenue in each month, plus every month's revenue for those SKUs."""
    rev = revenue_lines(df, m)
    months = sorted(df["month"].unique())
    piv = rev.pivot_table(index=["sku", "category"], columns="month", values="amount", aggfunc="sum",
                          fill_value=0.0, observed=True).reindex(columns=months, fill_value=0.0)
    n = ds["publish"]["top_skus"]
    keep: set[tuple[str, str]] = set(piv.sum(axis=1).nlargest(n).index)
    for mo in months:
        keep |= set(piv[mo].nlargest(n).index)
    piv = piv.loc[sorted(keep, key=lambda k: -piv.loc[k].sum())]
    return {
        "months": months,
        "rows": [{"k": k[0], "c": k[1], "m": [int(round(v)) for v in row]}
                 for k, row in zip(piv.index, piv.values, strict=True)],
    }


def pareto(df: pd.DataFrame, ds: dict[str, Any], m: dict[str, Any]) -> dict[str, Any]:
    """Cumulative revenue share by SKU rank, sampled to a fixed number of points."""
    sr = revenue_lines(df, m).groupby("sku")["amount"].sum().sort_values(ascending=False)
    sr = sr[sr > 0]
    if sr.empty:
        return {"n": 0, "pts": []}
    cum = (sr.cumsum() / sr.sum()).to_numpy()
    n = len(cum)
    idx = sorted({int(i) for i in np.linspace(0, n - 1, min(n, ds["publish"]["pareto_points"]))})
    return {"n": n, "pts": [[round((i + 1) / n, 4), round(float(cum[i]), 4)] for i in idx]}


def reconciliation(raw: pd.DataFrame, clean_df: pd.DataFrame, ds: dict[str, Any], m: dict[str, Any]) -> dict:
    """Numbers for the Tableau acceptance test (see docs/RECONCILIATION.md)."""
    amount_col = next(src for src, spec in ds["schema"].items() if spec["name"] == "amount")
    raw_sum = float(pd.to_numeric(raw[amount_col], errors="coerce").sum())
    target = ds.get("acceptance", {}).get("reconcile_to_tableau_total")
    excl = clean_df[clean_df["status_group"].isin(m["revenue_excludes"])]
    by_group = excl.groupby("status_group", observed=True)["amount"].sum()
    out = {
        "raw_amount_sum": round(raw_sum, 2),
        "clean_amount_sum": round(float(clean_df["amount"].sum()), 2),
        "duplicate_amount_removed": round(raw_sum - float(clean_df["amount"].sum()), 2),
        "excluded_amount": {g: round(float(v), 2) for g, v in by_group.items()},
        "revenue": round(float(revenue_lines(clean_df, m)["amount"].sum()), 2),
    }
    if target:
        out["tableau_total"] = target
        out["gap_raw_vs_tableau"] = round(raw_sum - target, 2)
    return out
