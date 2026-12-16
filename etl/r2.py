"""Thin Cloudflare R2 client (S3 API). Credentials come from the environment or .env, never from the repo."""
from __future__ import annotations

import os
from pathlib import Path


def _load_dotenv(path: Path = Path(".env")) -> None:
    if not path.exists():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            k, v = line.split("=", 1)
            os.environ.setdefault(k.strip(), v.strip())


def client():
    """Return (boto3 S3 client, bucket name). Imported lazily so tests don't need boto3 configured."""
    import boto3

    _load_dotenv()
    need = ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET"]
    missing = [k for k in need if not os.environ.get(k)]
    if missing:
        raise RuntimeError(
            f"Missing R2 settings: {', '.join(missing)}. Copy .env.example to .env and fill it in."
        )
    s3 = boto3.client(
        "s3",
        endpoint_url=f"https://{os.environ['R2_ACCOUNT_ID']}.r2.cloudflarestorage.com",
        aws_access_key_id=os.environ["R2_ACCESS_KEY_ID"],
        aws_secret_access_key=os.environ["R2_SECRET_ACCESS_KEY"],
        region_name="auto",
    )
    return s3, os.environ["R2_BUCKET"]


def upload_raw(local: Path, prefix: str, day: str) -> str:
    """Upload a file to <prefix><day>/<name>. raw/ is immutable, so an existing key is never overwritten."""
    s3, bucket = client()
    key = f"{prefix}{day}/{local.name}"
    try:
        s3.head_object(Bucket=bucket, Key=key)
    except s3.exceptions.ClientError as e:
        if e.response.get("Error", {}).get("Code") not in ("404", "NoSuchKey", "NotFound"):
            raise
    else:
        raise FileExistsError(f"r2://{bucket}/{key} already exists; raw/ is immutable. "
                              "Rename the file to re-upload.")
    s3.upload_file(str(local), bucket, key)
    return f"r2://{bucket}/{key}"


def latest_raw_key(prefix: str) -> str:
    """Newest object under the raw prefix (folders are dated YYYY-MM-DD, so the last key sorts newest)."""
    s3, bucket = client()
    keys: list[str] = []
    for page in s3.get_paginator("list_objects_v2").paginate(Bucket=bucket, Prefix=prefix):
        keys += [o["Key"] for o in page.get("Contents", []) if not o["Key"].endswith("/")]
    if not keys:
        raise FileNotFoundError(f"No raw files under r2://{bucket}/{prefix}. "
                                "Run `python -m etl upload <file>` first.")
    return sorted(keys)[-1]


def download(key: str, dest: Path) -> Path:
    s3, bucket = client()
    dest.parent.mkdir(parents=True, exist_ok=True)
    s3.download_file(bucket, key, str(dest))
    return dest


def upload(local: Path, key: str) -> str:
    s3, bucket = client()
    s3.upload_file(str(local), bucket, key)
    return f"r2://{bucket}/{key}"
