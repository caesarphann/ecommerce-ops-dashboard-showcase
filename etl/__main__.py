"""CLI entry point: `python -m etl <command>`.

  check                  validate the YAML config
  upload <file>          copy a local raw file to R2 raw/<dataset>/<YYYY-MM-DD>/ (never overwrites)
  run                    newest raw file in R2 -> clean -> processed parquet in R2 -> src/data/*.json
  run --file <path>      same, but read a local file (works before R2 is set up)
  run --file <p> --local don't touch R2 at all; the parquet goes to ./data/processed/ (gitignored)
"""
from __future__ import annotations

import argparse
import sys
from datetime import date
from pathlib import Path

from . import config


def cmd_check(_: argparse.Namespace) -> int:
    ds = config.dataset()
    m = config.metrics()
    r = config.insights()
    print(f"dataset {ds['name']}: {len(ds['schema'])} columns, {len(ds['status_groups'])} status groups")
    print(f"metrics: {len(m['scorecard'])} scorecard tiles; insight rules: {len(r['rules'])}")
    return 0


def cmd_upload(args: argparse.Namespace) -> int:
    from . import r2

    path = Path(args.file)
    if not path.is_file():
        print(f"File not found: {path}", file=sys.stderr)
        return 1
    print("uploaded", r2.upload_raw(path, config.dataset()["storage"]["raw"], date.today().isoformat()))
    return 0


def cmd_run(args: argparse.Namespace) -> int:
    from .clean import ValidationError
    from .pipeline import LOCAL_DATA, run

    if args.file:
        raw_path, label = Path(args.file), Path(args.file).name
    elif args.local:
        print("--local needs --file", file=sys.stderr)
        return 2
    else:
        from . import r2

        key = r2.latest_raw_key(config.dataset()["storage"]["raw"])
        raw_path = r2.download(key, LOCAL_DATA / "raw" / Path(key).name)
        label = key
    try:
        res = run(raw_path, label, to_r2=not args.local)
    except ValidationError as e:
        print(f"VALIDATION FAILED, nothing published.\n{e}", file=sys.stderr)
        return 1
    rows = res["meta"]["rows"]
    rec = res["meta"]["reconciliation"]
    print(f"read {rows['raw_rows']:,} rows, removed {rows.get('duplicates_removed', 0)} duplicates, "
          f"{rows['clean_rows']:,} clean rows; validation passed")
    print(f"processed -> {res['processed']}")
    for name, size in res["sizes"].items():
        print(f"  src/data/{name:14s} {size / 1024:7.1f} KB")
    over = "  (OVER the 500 KB budget)" if res["over_budget"] else ""
    print(f"  total {res['total_bytes'] / 1024:.1f} KB{over}")
    print(f"revenue ${rec['revenue']:,.0f}; raw sum ${rec['raw_amount_sum']:,.0f}; "
          f"Tableau ${rec.get('tableau_total', 0):,.0f} (see docs/RECONCILIATION.md)")
    return 0


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="python -m etl", description="E-commerce ops pipeline")
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("check", help="validate the YAML config").set_defaults(fn=cmd_check)
    up = sub.add_parser("upload", help="upload a local raw file to R2 raw/")
    up.add_argument("file")
    up.set_defaults(fn=cmd_upload)
    rn = sub.add_parser("run", help="extract -> clean -> aggregate -> insights -> publish")
    rn.add_argument("--file", help="read this local raw file instead of the newest one in R2")
    rn.add_argument("--local", action="store_true", help="skip R2 entirely (needs --file)")
    rn.set_defaults(fn=cmd_run)
    args = p.parse_args(argv)
    return args.fn(args)


if __name__ == "__main__":
    raise SystemExit(main())
