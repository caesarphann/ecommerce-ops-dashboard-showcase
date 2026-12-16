from etl import aggregate


def test_month_kpis(clean_df, cfg):
    _, m, _ = cfg
    k = aggregate.kpis(clean_df, m)["byMonth"]
    apr, may = k["2022-04"], k["2022-05"]
    assert apr["revenue"] == 50 + 9 * 200            # cancelled lines excluded
    assert apr["orders"] == 10 and apr["all_orders"] == 12
    assert apr["cancellation_rate"] == round(2 / 12, 5)
    assert apr["revenue_lost"] == 300
    assert may["revenue"] == 1000 and may["orders"] == 4
    assert may["return_rate"] == round(1 / 8, 5)
    assert may["aov"] == 250
    # last 7 days of May with data are May 19-25: only cancellations and the return, so no revenue
    assert may["revenue_7d"] == 0


def test_encode_round_trips(clean_df, cfg):
    ds, m, _ = cfg
    c = aggregate.cube(clean_df, ds)
    assert c["cols"][:2] == ["m", "c"] and c["cols"][-3:] == ["o", "u", "r"]
    total = sum(r[-1] for r in c["rows"])
    assert total == round(clean_df["amount"].sum())
    sg = c["dims"]["sg"]
    cancelled = sum(r[-3] for r in c["rows"] if sg[r[c["cols"].index("sg")]] == "Cancelled")
    assert cancelled == 5


def test_daily_has_only_revenue_lines(clean_df, cfg):
    ds, m, _ = cfg
    d = aggregate.daily(clean_df, ds, m)
    assert sum(r[d["cols"].index("r")] for r in d["rows"]) == 50 + 9 * 200 + 1000


def test_pareto_and_skus(clean_df, cfg):
    ds, m, _ = cfg
    p = aggregate.pareto(clean_df, ds, m)
    assert p["pts"][-1][1] == 1.0
    s = aggregate.skus(clean_df, ds, m)
    assert s["months"] == ["2022-04", "2022-05"]
    assert all(len(r["m"]) == 2 for r in s["rows"])


def test_reconciliation(raw, clean_df, cfg):
    ds, m, _ = cfg
    r = aggregate.reconciliation(raw, clean_df, ds, m)
    assert r["duplicate_amount_removed"] == 200
    assert r["excluded_amount"] == {"Cancelled": 300, "Returned": 400}
    assert r["revenue"] == 2850
