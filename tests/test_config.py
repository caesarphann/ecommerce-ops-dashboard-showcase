from etl import config
from etl.__main__ import main


def test_dataset_config_is_complete():
    ds = config.dataset()
    assert ds["currency"]["display"] == "USD"
    names = [c["name"] for c in ds["schema"].values()]
    assert len(names) == len(set(names)), "clean column names must be unique"
    groups = [s for v in ds["status_groups"].values() for s in v]
    assert len(groups) == len(set(groups)), "a raw status can only belong to one group"


def test_scorecard_metrics_are_defined():
    m = config.metrics()
    assert m["scorecard"] == ["revenue", "revenue_7d", "orders", "aov", "cancellation_rate", "return_rate"]
    for key in m["scorecard"]:
        assert m[key]["better"] in {"higher", "lower"}


def test_cli_check_runs():
    assert main(["check"]) == 0
