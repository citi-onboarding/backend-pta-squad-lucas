## Why

The churn features counted purchases only from the spreadsheets (until 2026-09-30)
and from portal orders. The ERP sync brings titles, not orders, so every purchase
made in the ERP since October was invisible: each customer looked idle a little
longer every day, crossed 90 days, and dropped out of the risk list. Production and
local databases showed zero risks; at one point every remaining customer was HIGH.

## What Changes

- An issued ERP title is a purchase event: the titles of one ERP order
  (`receivables.erp_order_number`) are one invoiced order, dated at the first issue
  and worth the sum of its titles (RN-17: revenue is issued titles, ERP from
  2026-10-01).
- The order number is the key, so an order in the spreadsheets and in the ERP counts
  once, with the ERP values (RN-09), and a portal order sent to the ERP keeps its own
  values.
- Non-goals: no change to the model, its thresholds or the stored contracts; no
  schema change.

## Capabilities

### New Capabilities

<!-- None. -->

### Modified Capabilities

- `churn-feature-computation`: states where October 2026+ ERP-invoiced orders come
  from.

## Impact

- **API / database:** none (reads the existing `receivables.erp_order_number`).
- **Data:** recency, order counts and revenue windows from October 2026 on now
  include ERP purchases; the features and risks must be recalculated once deployed.
- **Documentation:** change summary.
