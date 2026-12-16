import json

import pytest

from etl import pipeline, r2
from etl.__main__ import main


@pytest.fixture
def raw_csv(tmp_path, raw):
    p = tmp_path / "report.csv"
    raw.to_csv(p, index=False)
    return p


def test_run_local_end_to_end(raw_csv, tmp_path, monkeypatch):
    monkeypatch.setattr(pipeline, "LOCAL_DATA", tmp_path / "data")
    out = tmp_path / "out"
    res = pipeline.run(raw_csv, "report.csv", to_r2=False, out_dir=out)
    names = {p.name for p in out.iterdir()}
    assert names == {"kpis.json", "cube.json", "daily.json", "catsize.json", "skus.json", "pareto.json",
                     "insights.json", "meta.json"}
    meta = json.loads((out / "meta.json").read_text())
    assert meta["validation"] == "passed" and meta["rows"]["clean_rows"] == 20
    assert meta["metrics"]["revenue"]["label"] == "Revenue"
    assert (tmp_path / "data" / "processed" / "orders.parquet").exists()
    assert not res["over_budget"]


def test_failed_validation_publishes_nothing(raw, tmp_path, monkeypatch):
    raw.loc[0, "Status"] = "Teleported"
    p = tmp_path / "bad.csv"
    raw.to_csv(p, index=False)
    monkeypatch.setattr(pipeline, "LOCAL_DATA", tmp_path / "data")
    monkeypatch.setattr(pipeline, "write_json", lambda *a, **k: pytest.fail("JSON must not be written"))
    assert main(["run", "--file", str(p), "--local"]) == 1
    assert not (tmp_path / "data").exists()


def test_local_needs_file():
    assert main(["run", "--local"]) == 2


class FakeS3:
    class exceptions:  # noqa: N801 - mirrors boto3's attribute name
        class ClientError(Exception):
            def __init__(self, code):
                self.response = {"Error": {"Code": code}}

    def __init__(self):
        self.objects = {}

    def head_object(self, Bucket, Key):  # noqa: N803 - boto3 argument names
        if Key not in self.objects:
            raise self.exceptions.ClientError("404")

    def upload_file(self, path, bucket, key):
        self.objects[key] = open(path, "rb").read()


def test_upload_raw_never_overwrites(tmp_path, monkeypatch):
    s3 = FakeS3()
    monkeypatch.setattr(r2, "client", lambda: (s3, "portfolio-data"))
    f = tmp_path / "report.xlsx"
    f.write_bytes(b"x")
    assert r2.upload_raw(f, "raw/ecommerce-ops/", "2026-12-11") == \
        "r2://portfolio-data/raw/ecommerce-ops/2026-12-11/report.xlsx"
    with pytest.raises(FileExistsError):
        r2.upload_raw(f, "raw/ecommerce-ops/", "2026-12-11")
