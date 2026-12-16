"""Rules-based insights for every ordered month pair (DECISIONS #4, #7).

Each rule in config/insights.yml has a `type`; EVALUATORS maps the type to a function. A rule returns
None (nothing worth saying) or one insight: {rule, severity, headline, detail, section}.
Severity is one of: good, info, warning, critical.
"""
from __future__ import annotations

from collections.abc import Callable
from itertools import permutations
from typing import Any

import pandas as pd

from .aggregate import rate, revenue_lines

Insight = dict[str, Any]


def month_name(m: str) -> str:
    return pd.Timestamp(f"{m}-01").strftime("%B")


def money(v: float) -> str:
    sign = "−" if v < 0 else ""
    v = abs(v)
    return f"{sign}${v / 1e6:.1f}M" if v >= 1e6 else f"{sign}${v / 1e3:.0f}K"


def signed_money(v: float) -> str:
    return ("+" if v >= 0 else "") + money(v)


def pct(v: float, digits: int = 1) -> str:
    return f"{v * 100:.{digits}f}%"


def signed(v: float, digits: int = 1) -> str:
    """+1.2 / −1.2 with a true minus sign, matching the money format."""
    return f"{'−' if v < 0 else '+'}{abs(v):.{digits}f}"


class Ctx:
    """Everything a rule needs for one (current, baseline) pair."""

    def __init__(self, df: pd.DataFrame, cur: str, base: str, metrics: dict, ds: dict, defaults: dict):
        self.cur, self.base = cur, base
        self.dfc, self.dfb = df[df["month"] == cur], df[df["month"] == base]
        self.m, self.ds, self.defaults = metrics, ds, defaults
        # driver/segment names in YAML are clean column names
        self.columns = set(df.columns)

    def col(self, name: str) -> str:
        if name not in self.columns:
            raise ValueError(f"Insight rule refers to unknown column '{name}'")
        return name


def revenue_change(ctx: Ctx, rule: dict) -> Insight | None:
    rb, rc = revenue_lines(ctx.dfb, ctx.m), revenue_lines(ctx.dfc, ctx.m)
    Rb, Rc = rb["amount"].sum(), rc["amount"].sum()
    Ob, Oc = rb["order_id"].nunique(), rc["order_id"].nunique()
    if not Rb or not Ob or not Oc:
        return None
    Ab, Ac = Rb / Ob, Rc / Oc
    orders_effect = (Oc - Ob) * Ab
    aov_effect = (Ac - Ab) * Oc
    up = Rc >= Rb
    ch = Rc / Rb - 1
    if abs(orders_effect) > abs(aov_effect):
        why = "more orders, not bigger ones" if up else "fewer orders, not smaller ones"
    else:
        why = "bigger orders, not more of them" if up else "smaller orders, not fewer of them"
    cur, base = month_name(ctx.cur), month_name(ctx.base)
    return {
        "severity": "good" if up else "warning",
        "headline": f"Revenue {'up' if up else 'down'} {pct(abs(ch))} to {money(Rc)}",
        "detail": (f"Order volume explains {signed_money(orders_effect)} and order size "
                   f"(AOV {signed((Ac / Ab - 1) * 100)}%) explains {signed_money(aov_effect)}. "
                   f"The change is about {why}."),
        "page_headline": f"{cur} revenue {'rose' if up else 'fell'} {abs(ch) * 100:.0f}% vs {base}: {why}",
    }


def _driver(ctx: Ctx, group: str, dims: list[str]) -> tuple[str, Any, int, float, int, int] | None:
    """Segment with the largest change in orders in `group`, across the driver dimensions."""
    best = None
    min_n = ctx.defaults.get("min_volume", 0)
    for dim in dims:
        c = ctx.col(dim)
        counts = {}
        for key, d in (("b", ctx.dfb), ("c", ctx.dfc)):
            counts[key] = d[d["status_group"] == group].groupby(c, observed=True)["order_id"].nunique()
            counts[key + "_all"] = d.groupby(c, observed=True)["order_id"].nunique()
        big = counts["b_all"][counts["b_all"] >= min_n].index.intersection(
            counts["c_all"][counts["c_all"] >= min_n].index)
        diff = counts["c"].sub(counts["b"], fill_value=0).reindex(big, fill_value=0)
        total = counts["c"].sum() - counts["b"].sum()
        if diff.empty or total == 0 or (diff == 0).all():
            continue
        k = diff.abs().idxmax()
        before, after = int(counts["b"].get(k, 0)), int(counts["c"].get(k, 0))
        cand = (dim, k, int(diff[k]), float(diff[k] / total), before, after)
        if best is None or abs(cand[2]) > abs(best[2]):
            best = cand
    return best


def rate_change(ctx: Ctx, rule: dict) -> Insight | None:
    spec = ctx.m[rule["metric"]]
    group = spec["status_group"]
    rb, rc = rate(ctx.dfb, group), rate(ctx.dfc, group)
    if not rb:
        return None
    rel = (rc - rb) / rb
    if abs(rel) < rule.get("threshold_rel", 0):
        return None
    sev_cfg = rule.get("severity", {})
    better_lower = spec.get("better") == "lower"
    worse = rel > 0 if better_lower else rel < 0
    if worse and abs(rel) > sev_cfg.get("critical", float("inf")):
        severity = "critical"
    elif worse and abs(rel) > sev_cfg.get("warning", 0):
        severity = "warning"
    else:
        severity = "good"
    pts = (rc - rb) * 100
    detail = f"{pct(rb)} in {month_name(ctx.base)} vs {pct(rc)} in {month_name(ctx.cur)} ({signed(pts)} pts)."
    drv = _driver(ctx, group, rule.get("drivers", []))
    if drv:
        dim, k, _, share, a, b = drv
        detail += (f" Largest contributor: {dim} = {k}, {a:,} → {b:,} orders "
                   f"({share * 100:.0f}% of the net change).")
    return {
        "severity": severity,
        "headline": (f"{spec['label']} {'up' if rel > 0 else 'down'} {abs(rel) * 100:.0f}% "
                     f"({pct(rb)} → {pct(rc)})"),
        "detail": detail,
    }


def segment_movers(ctx: Ctx, rule: dict) -> Insight | None:
    c = ctx.col(rule["by"])
    rb = revenue_lines(ctx.dfb, ctx.m).groupby(c, observed=True)["amount"].sum()
    rc = revenue_lines(ctx.dfc, ctx.m).groupby(c, observed=True)["amount"].sum()
    t = pd.DataFrame({"b": rb, "c": rc}).fillna(0)
    t = t[t["b"] >= rule.get("min_baseline_revenue", 0)]
    if len(t) < 2:
        return None
    t["g"] = t["c"] / t["b"] - 1
    t = t.sort_values("g")
    worst, best = t.index[0], t.index[-1]
    gw, gb = t.loc[worst, "g"], t.loc[best, "g"]
    label = rule.get("label", rule["by"] + " segments")
    return {
        "severity": "warning" if gw <= rule.get("warn_below", -0.1) else "info",
        "headline": (f"{worst} moved most among major {label} ({signed(gw * 100, 0)}%); "
                     f"{best} did best ({signed(gb * 100, 0)}%)"),
        "detail": f"{worst} went from {money(t.loc[worst, 'b'])} to {money(t.loc[worst, 'c'])}.",
    }


def rate_gap(ctx: Ctx, rule: dict) -> Insight | None:
    spec = ctx.m[rule["metric"]]
    c = ctx.col(rule["by"])
    subj, ref = rule["compare"]
    rs = rate(ctx.dfc[ctx.dfc[c] == subj], spec["status_group"])
    rr = rate(ctx.dfc[ctx.dfc[c] == ref], spec["status_group"])
    if not rr:
        return None
    ratio = rs / rr
    label = spec["label"].lower()
    return {
        "severity": "warning" if ratio > rule.get("warn_ratio", float("inf")) else "info",
        "headline": f"{subj} orders have {ratio:.1f}× the {ref} {label} in {month_name(ctx.cur)}",
        "detail": f"{subj} {pct(rs)} vs {ref} {pct(rr)}.",
    }


EVALUATORS: dict[str, Callable[[Ctx, dict], Insight | None]] = {
    "revenue_change": revenue_change,
    "rate_change": rate_change,
    "segment_movers": segment_movers,
    "rate_gap": rate_gap,
}


def evaluate_pair(df: pd.DataFrame, cur: str, base: str, rules_cfg: dict, metrics: dict, ds: dict) -> dict:
    ctx = Ctx(df, cur, base, metrics, ds, rules_cfg.get("defaults", {}))
    items: list[Insight] = []
    page_headline = None
    for rule in rules_cfg["rules"]:
        fn = EVALUATORS.get(rule["type"])
        if fn is None:
            raise ValueError(f"Rule {rule['id']} has unknown type '{rule['type']}'")
        ins = fn(ctx, rule)
        if ins is None:
            continue
        page_headline = page_headline or ins.pop("page_headline", None)
        ins.pop("page_headline", None)
        items.append({"rule": rule["id"], "section": rule["section"], **ins})
    return {"headline": page_headline, "items": items}


def all_pairs(df: pd.DataFrame, rules_cfg: dict, metrics: dict, ds: dict) -> dict[str, Any]:
    """Keyed "<current>|<baseline>" for every ordered pair of months."""
    months = sorted(df["month"].unique())
    return {f"{c}|{b}": evaluate_pair(df, c, b, rules_cfg, metrics, ds) for c, b in permutations(months, 2)}
