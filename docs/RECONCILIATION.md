# Revenue reconciliation: Tableau vs raw vs dashboard (Milestone 2 acceptance test)

Session 4 · 2026-12-11 · Source: `amazon_salesreport.xlsx` (128,975 lines). Numbers are regenerated on every
run in `src/data/meta.json` → `reconciliation`.

| Figure | Amount (USD label) | What it is |
| --- | ---: | --- |
| Raw `SUM(Amount)` | 78,592,678 | Every line in the file, nulls ignored |
| − exact duplicates (6 lines) | −2,635 | Removed by the pipeline (they differ only in the `index` column) |
| Clean `SUM(amount)` | 78,590,043 | After dedupe; 7,795 null amounts filled with 0 |
| − Cancelled lines | −6,919,284 | Of which 3,190,172 sits on cancelled lines with **Qty = 0** |
| − Returned lines | −1,384,559 | Returned to seller, returning, rejected by buyer |
| **Dashboard Revenue** | **70,286,200** | DECISIONS #5: lines not cancelled or returned |
| Tableau total | 74,672,870 | `SUM(Amount)` in the original workbook |

## Why Tableau shows 74.67M
The gap from the raw sum is **3,919,808 (5.0%)**. No single obvious filter reproduces it to the dollar, so the
workbook must have had a filter or extract setting we can't see from the file. We tested every combination of up
to four plausible filters (dates, quantity, status, B2B, courier status, country, duplicates). The closest:

| Filters applied to the raw file | Total | Off by |
| --- | ---: | ---: |
| Qty > 0, dates Apr 1–Jun 29 (drop Mar 31), status not Pending, status not "Other" | 74,678,703 | 5,833 (0.008%) |
| Qty > 0, dates Apr 1–Jun 29, status not Pending | 74,681,836 | 8,966 (0.012%) |
| Qty > 0 only | 75,402,506 | 729,636 |

The most likely story is that the Tableau view **dropped zero-quantity lines** (almost all are cancellations that
still carry an amount, $3.19M), **started on 1 April** and **left out Pending orders**. This gets to within 0.01%.

## What this means for the dashboard
- Tableau's 74.67M was not a revenue figure: it still included most cancelled and all returned amounts.
- The dashboard reports **Revenue = 70.29M**, with the definition shown on the page. Revenue lost (cancelled plus
  returned, 8.30M) is in the variance table.
- Acceptance: the gap is **documented, not matched** (DECISIONS #11). If CP can open the Tableau workbook and
  read its filters, add a line here; nothing in the pipeline needs to change.
