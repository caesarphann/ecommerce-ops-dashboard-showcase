import pandas as pd
import pytest

from etl.clean import ValidationError, clean


def test_clean_dedupes_fills_and_normalises(raw, cfg):
    df, summary = clean(raw, cfg[0])
    assert summary["duplicates_removed"] == 1
    assert summary["nulls_filled"]["amount"] == 1
    assert df["amount"].isna().sum() == 0
    assert set(df["category"]) == {"Tops", "Kurta"}          # title case + Top -> Tops
    assert df["ship_postal_code"].iloc[0] == "411001"        # no Excel ".0"
    assert "index" not in df.columns and "Unnamed: 22" not in df.columns


def test_march_31_is_folded_into_april(clean_df):
    assert clean_df.loc[clean_df["order_date"] == pd.Timestamp("2022-03-31"), "month"].tolist() == ["2022-04"]
    assert sorted(clean_df["month"].unique()) == ["2022-04", "2022-05"]


def test_status_groups_and_promo_flag(clean_df):
    assert set(clean_df["status_group"]) == {"Shipped / delivered", "Cancelled", "Returned"}
    assert clean_df["has_promo"].sum() == 4


def test_unknown_status_stops_the_run(raw, cfg):
    raw.loc[0, "Status"] = "Teleported"
    with pytest.raises(ValidationError, match="Teleported"):
        clean(raw, cfg[0])


def test_pandera_rejects_bad_values(raw, cfg):
    raw.loc[2, "Fulfilment"] = "Drone"
    raw.loc[3, "Amount"] = -5
    with pytest.raises(ValidationError) as e:
        clean(raw, cfg[0])
    assert "fulfilment" in str(e.value) and "amount" in str(e.value)


def test_missing_column_stops_the_run(raw, cfg):
    with pytest.raises(ValidationError, match="SKU"):
        clean(raw.drop(columns=["SKU"]), cfg[0])
