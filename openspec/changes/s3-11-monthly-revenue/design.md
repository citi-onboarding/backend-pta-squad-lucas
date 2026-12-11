## Context

S2-07 unifies issued receivables and already handles ERP precedence across period boundaries. Category amounts have a separate basis. ERP synchronization persists titles and products. Portal orders hold only the lines recorded through the portal.

## Goals and Boundaries

Keep monthly and weekly revenue on the same RN-17 calculation. Expose a read-only category breakdown from existing order items, with coverage information. ERP synchronization, migrations, and individual-month year-over-year data are outside the change.

## Decisions

- Read issued receivables for the series window using the existing dashboard helper and aggregate by the stored issue month in one pass. Monthly detail reuses the selected-month title window and seller aggregation. Summing complete weeks that cross a month boundary would include days from another month.
- Use the dashboard business clock in Recife for the current cutoff day. Follow the existing storage conventions for historical date-only values and convert portal order timestamps to Recife business bounds for category selection.
- For the historical slice, match invoiced `HistoricalOrderItem.productCode` to `Product.erpId` and group `totalCents`. For the portal slice, use `OrderItem.subtotalCents` and the product relation on orders with `SENT_TO_ERP` and an ERP order number. Group each line once and do not allocate title amounts by product.
- Compare unique billed order references from the unified title set with the eligible order items. Match on order number and ERP customer code within the appropriate source. Preserve missing catalog matches as an uncategorized group and report the associated coverage gap. Keep the additional reads in the dashboard module.
- Publish additive Zod-validated operations with the dashboard's existing session and role guards. Redeploying the previous backend removes only the new operations.

## Risks and Trade-offs

- Titles and items use different dates and amounts. The breakdown reports recorded order-item values and coverage relative to identifiable billed orders. It leaves monthly revenue and seller totals derived from titles.
- Some ERP-billed orders were entered outside the portal. Coverage is partial or unavailable when their items are missing. This feature makes no external ERP requests.
- The reconciliation example must use the parts of weeks within the selected calendar month and the same issued-title rule at month boundaries.
