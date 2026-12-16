import pytest

from etl import insights


def items(clean_df, cfg, cur="2022-05", base="2022-04"):
    ds, m, rules = cfg
    return {i["rule"]: i for i in insights.evaluate_pair(clean_df, cur, base, rules, m, ds)["items"]}


def rule(cfg, rid):
    return next(r for r in cfg[2]["rules"] if r["id"] == rid)


def test_every_rule_type_has_an_evaluator(cfg):
    for r in cfg[2]["rules"]:
        assert r["type"] in insights.EVALUATORS


def test_all_ordered_pairs(clean_df, cfg):
    ds, m, rules = cfg
    out = insights.all_pairs(clean_df, rules, m, ds)
    assert set(out) == {"2022-05|2022-04", "2022-04|2022-05"}


def test_revenue_change(clean_df, cfg):
    ds, m, rules = cfg
    res = insights.evaluate_pair(clean_df, "2022-05", "2022-04", rules, m, ds)
    rc = items(clean_df, cfg)["revenue_change"]
    assert rc["severity"] == "warning"
    assert rc["headline"] == "Revenue down 45.9% to $1K"
    assert "fewer orders, not smaller ones" in rc["detail"]
    assert res["headline"] == "May revenue fell 46% vs April: fewer orders, not smaller ones"
    up = items(clean_df, cfg, "2022-04", "2022-05")["revenue_change"]
    assert up["severity"] == "good"


def test_cancellation_rate_worse_is_critical(clean_df, cfg):
    i = items(clean_df, cfg)["cancellation_rate_change"]
    # 2/12 = 16.7% -> 3/8 = 37.5%: +125% relative
    assert i["severity"] == "critical"
    assert i["headline"].startswith("Cancellation rate up 125%")
    assert "+20.8 pts" in i["detail"]


def test_rate_drop_is_good(clean_df, cfg):
    i = items(clean_df, cfg, "2022-04", "2022-05")["return_rate_change"]
    assert i["severity"] == "good" and "down" in i["headline"]


def test_rate_change_below_threshold_is_silent(clean_df, cfg):
    ds, m, _ = cfg
    r = dict(rule(cfg, "cancellation_rate_change"), threshold_rel=5.0)
    ctx = insights.Ctx(clean_df, "2022-05", "2022-04", m, ds, {})
    assert insights.rate_change(ctx, r) is None


def test_driver_respects_min_volume(clean_df, cfg):
    ds, m, _ = cfg
    r = rule(cfg, "cancellation_rate_change")
    loose = insights.Ctx(clean_df, "2022-05", "2022-04", m, ds, {"min_volume": 1})
    assert "Largest contributor: category = Kurta" in insights.rate_change(loose, r)["detail"]
    strict = insights.Ctx(clean_df, "2022-05", "2022-04", m, ds, {"min_volume": 100})
    assert "Largest contributor" not in insights.rate_change(strict, r)["detail"]


def test_segment_movers(clean_df, cfg):
    ds, m, _ = cfg
    r = dict(rule(cfg, "category_movers"), min_baseline_revenue=0)
    ctx = insights.Ctx(clean_df, "2022-05", "2022-04", m, ds, {})
    i = insights.segment_movers(ctx, r)
    assert i["headline"].startswith("Tops moved most among major categories (−100%)")
    assert i["severity"] == "warning"
    # with the real threshold ($1M) no segment qualifies, so the rule stays silent
    assert insights.segment_movers(ctx, rule(cfg, "category_movers")) is None


def test_rate_gap(clean_df, cfg):
    ds, m, _ = cfg
    ctx = insights.Ctx(clean_df, "2022-04", "2022-05", m, ds, {})
    # April: Merchant 1/1 cancelled, Amazon 1/11 cancelled
    i = insights.rate_gap(ctx, rule(cfg, "channel_cancel_gap"))
    assert i["severity"] == "warning"
    assert i["headline"] == "Merchant orders have 11.0× the Amazon cancellation rate in April"


def test_unknown_rule_type_fails(clean_df, cfg):
    ds, m, rules = cfg
    bad = {"rules": [{"id": "x", "type": "astrology", "section": "track"}]}
    with pytest.raises(ValueError, match="astrology"):
        insights.evaluate_pair(clean_df, "2022-05", "2022-04", bad, m, ds)


def test_formatting():
    assert insights.money(-2_380_000) == "−$2.4M"
    assert insights.signed_money(45_000) == "+$45K"
    assert insights.signed(-0.4) == "−0.4"
