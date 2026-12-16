"""Extract and clean: raw file -> typed, deduplicated order lines, validated with pandera.

Everything dataset-specific (column names, types, allowed values, status groups) comes from datasets/*.yml.
"""
from __future__ import annotations

from pathlib import Path
from typing import Any

import pandas as pd
import pandera.pandas as pa


class ValidationError(RuntimeError):
    """Raised when the raw or clean data breaks a rule. Nothing is published when this happens."""


def read_raw(path: str | Path) -> pd.DataFrame:
    """Read an xlsx or csv file exactly as received (no cleaning yet)."""
    p = Path(path)
    if p.suffix.lower() in (".xlsx", ".xls"):
        df = pd.read_excel(p)
    elif p.suffix.lower() == ".csv":
        df = pd.read_csv(p, low_memory=False)
    else:
        raise ValueError(f"Unsupported file type: {p.suffix} (use .xlsx or .csv)")
    df.columns = [str(c).strip() for c in df.columns]
    return df


def _normalize(s: pd.Series, rule: dict[str, Any]) -> pd.Series:
    s = s.astype("string").str.strip()
    if rule.get("case") == "title":
        s = s.str.title()
    return s.replace(rule.get("map", {}))


def _cast(s: pd.Series, typ: str) -> pd.Series:
    if typ == "date":
        return pd.to_datetime(s, errors="coerce").dt.normalize()
    if typ == "int":
        return pd.to_numeric(s, errors="coerce").astype("Int64")
    if typ == "float":
        return pd.to_numeric(s, errors="coerce").astype("float64")
    if typ == "bool":
        return s.map({True: True, False: False, "TRUE": True, "FALSE": False, "True": True, "False": False})
    # str and category: text with no trailing ".0" from Excel numbers (postal codes)
    out = s.astype("string").str.strip()
    out = out.str.replace(r"^(\d+)\.0$", r"\1", regex=True)
    return out.astype("category") if typ == "category" else out


def status_lookup(ds: dict[str, Any]) -> dict[str, str]:
    return {raw: group for group, raws in ds["status_groups"].items() for raw in raws}


def clean(raw: pd.DataFrame, ds: dict[str, Any]) -> tuple[pd.DataFrame, dict[str, Any]]:
    """Return (clean order lines, a summary of what cleaning did)."""
    schema = ds["schema"]
    missing = [c for c in schema if c not in raw.columns]
    if missing:
        raise ValidationError(f"Raw file is missing columns: {missing}")

    df = raw.drop(columns=[c for c in ds.get("drop_columns", []) if c in raw.columns])
    df = df[list(schema)]
    summary: dict[str, Any] = {"raw_rows": int(len(raw))}

    if ds.get("dedupe") == "exact_row":
        before = len(df)
        df = df.drop_duplicates()
        summary["duplicates_removed"] = int(before - len(df))

    out = pd.DataFrame(index=df.index)
    for src, spec in schema.items():
        col = df[src]
        if "fill_null" in spec:
            summary.setdefault("nulls_filled", {})[spec["name"]] = int(col.isna().sum())
            col = col.fillna(spec["fill_null"])
        if "normalize" in spec:
            col = _normalize(col, spec["normalize"])
        out[spec["name"]] = _cast(col, spec["type"])

    groups = status_lookup(ds)
    unmapped = sorted(set(out["status_raw"].dropna()) - set(groups))
    if unmapped:
        raise ValidationError(f"Statuses not in any status group (add them to the dataset YAML): {unmapped}")
    out["status_group"] = out["status_raw"].map(groups).astype("category")

    for name, rule in ds.get("derived", {}).items():
        if rule["rule"] == "not_null":
            out[name] = out[rule["from"]].notna()
        else:
            raise ValueError(f"Unknown derived rule: {rule['rule']}")

    month = out["order_date"].dt.strftime("%Y-%m")
    for day, target in ds.get("period", {}).get("fold", {}).items():
        month = month.mask(out["order_date"] == pd.Timestamp(day), target)
    out["month"] = month

    validate(out.reset_index(drop=True), ds)
    summary["clean_rows"] = int(len(out))
    return out.reset_index(drop=True), summary


def build_schema(ds: dict[str, Any]) -> pa.DataFrameSchema:
    """Translate the dataset YAML into a pandera schema."""
    cols: dict[str, pa.Column] = {}
    for spec in ds["schema"].values():
        checks = []
        if "allowed" in spec:
            checks.append(pa.Check.isin(spec["allowed"]))
        if "min" in spec:
            checks.append(pa.Check.ge(spec["min"]))
        nullable = not spec.get("required", False) and "fill_null" not in spec
        cols[spec["name"]] = pa.Column(checks=checks, nullable=nullable, coerce=False)
    cols["status_group"] = pa.Column(checks=pa.Check.isin(list(ds["status_groups"])), nullable=False)
    cols["month"] = pa.Column(str, checks=pa.Check.str_matches(r"^\d{4}-\d{2}$"), nullable=False)
    return pa.DataFrameSchema(cols, strict=False)


def validate(df: pd.DataFrame, ds: dict[str, Any]) -> None:
    try:
        build_schema(ds).validate(df, lazy=True)
    except pa.errors.SchemaErrors as e:
        fc = e.failure_cases[["column", "check", "failure_case"]].head(20)
        raise ValidationError(f"Clean data failed validation:\n{fc.to_string(index=False)}") from None
