## Why

Managers and finance users need calendar-month revenue and its breakdowns to see longer-term changes in the commercial dashboard (F15). Weekly revenue already defines how issued receivables cross the spreadsheet-to-ERP cutoff.

## What Changes

- Add a monthly revenue series from January 2025 through the current month and a selected-month breakdown by seller and product category.
- Calculate monthly and seller revenue from issued receivables under RN-17. Use stored order items for the category amounts and report partial or unavailable category coverage.
- Defer individual-month year-over-year comparisons and ERP order item ingestion.

## Capabilities

### New Capabilities

- `monthly-revenue`: Read monthly revenue and a selected month's seller and product category breakdowns.

### Modified Capabilities

None.

## Impact

- Add `GET /api/v1/dashboard/monthly-revenue` and `GET /api/v1/dashboard/monthly-revenue/:month` to the dashboard module and publish both in OpenAPI. Access is restricted to authenticated managers and finance users.
- The requests are read-only against tables already present in the portal database. No migrations, ERP sync changes, or new logging fields are required.
- The companion web change consumes these endpoints. Record the validation and a calendar-month reconciliation example in the change documentation.
