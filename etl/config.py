"""Load dataset, metric and insight config. Everything dataset-specific lives in YAML, not code."""
from __future__ import annotations

from pathlib import Path
from typing import Any

import yaml

ROOT = Path(__file__).resolve().parent.parent


def load_yaml(path: str | Path) -> dict[str, Any]:
    p = Path(path)
    if not p.is_absolute():
        p = ROOT / p
    with p.open(encoding="utf-8") as fh:
        data = yaml.safe_load(fh)
    if not isinstance(data, dict):
        raise ValueError(f"{p} must contain a mapping at the top level")
    return data


def dataset(name: str = "ecommerce-ops") -> dict[str, Any]:
    cfg = load_yaml(f"datasets/{name}.yml")
    for key in ("name", "schema", "status_groups", "storage", "publish_dir"):
        if key not in cfg:
            raise ValueError(f"datasets/{name}.yml is missing '{key}'")
    return cfg


def metrics() -> dict[str, Any]:
    cfg = load_yaml("config/metrics.yml")
    missing = [m for m in cfg.get("scorecard", []) if m not in cfg]
    if missing:
        raise ValueError(f"scorecard lists undefined metrics: {missing}")
    return cfg


def insights() -> dict[str, Any]:
    return load_yaml("config/insights.yml")
