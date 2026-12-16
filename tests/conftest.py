"""A tiny synthetic raw file with the same columns as the real one (no real data in the repo)."""
from __future__ import annotations

import pandas as pd
import pytest

from etl import config

COLUMNS = ["index", "Order ID", "Date", "Status", "Fulfilment", "Sales Channel", "ship-service-level",
           "Style", "SKU", "Category", "Size", "ASIN", "Courier Status", "Qty", "currency", "Amount",
           "ship-city", "ship-state", "ship-postal-code", "ship-country", "promotion-ids", "B2B",
           "fulfilled-by", "Unnamed: 22"]


def line(i, order, day, status="Shipped", amount=100.0, cat="kurta", size="M", f="Amazon", qty=1, promo=None):
    return {
        "index": i, "Order ID": order, "Date": pd.Timestamp(day), "Status": status, "Fulfilment": f,
        "Sales Channel": "Amazon.in", "ship-service-level": "Expedited" if f == "Amazon" else "Standard",
        "Style": "S1", "SKU": f"SKU-{cat}-{size}", "Category": cat, "Size": size, "ASIN": "A1",
        "Courier Status": "Shipped", "Qty": qty, "currency": "INR" if amount is not None else None,
        "Amount": amount, "ship-city": "PUNE", "ship-state": "MAHARASHTRA", "ship-postal-code": 411001.0,
        "ship-country": "IN", "promotion-ids": promo, "B2B": False,
        "fulfilled-by": None if f == "Amazon" else "Easy Ship", "Unnamed: 22": None,
    }


def make_raw() -> pd.DataFrame:
    """April: 12 orders (2 cancelled, incl. Mar 31). May: 8 (3 cancelled, 1 returned). One duplicate."""
    rows, i = [], 0
    def add(**kw):
        nonlocal i
        rows.append(line(i, **kw))
        i += 1
    add(order="A0", day="2022-03-31", amount=50.0)                     # folded into April
    for n in range(9):
        add(order=f"A{n + 1}", day=f"2022-04-{n + 10}", amount=200.0, cat="Top" if n < 3 else "kurta",
            promo="P1" if n % 2 else None)
    add(order="A9", day="2022-04-29", status="Cancelled", amount=None, qty=0)   # null amount -> 0
    rows[-1]["Order ID"] = "A10"
    add(order="A11", day="2022-04-29", status="Cancelled", amount=300.0, f="Merchant")
    for n in range(4):
        add(order=f"M{n}", day=f"2022-05-{n + 10}", amount=250.0)
    for n in range(3):
        add(order=f"MC{n}", day=f"2022-05-2{n}", status="Cancelled", amount=0.0, qty=0, f="Merchant")
    add(order="MR", day="2022-05-25", status="Shipped - Returned to Seller", amount=400.0)
    df = pd.DataFrame(rows, columns=COLUMNS)
    dup = df.iloc[[1]].copy()
    dup["index"] = 999          # the real file's duplicates differ only in the index column
    return pd.concat([df, dup], ignore_index=True)


@pytest.fixture
def raw() -> pd.DataFrame:
    return make_raw()


@pytest.fixture
def cfg():
    return config.dataset(), config.metrics(), config.insights()


@pytest.fixture
def clean_df(raw, cfg):
    from etl.clean import clean

    return clean(raw, cfg[0])[0]
