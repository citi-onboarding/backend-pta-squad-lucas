## Why

The churn-risk list can show a spreadsheet purchase as the latest even when a newer order was invoiced in the ERP. The date can overstate how long a customer has gone without buying.

## What Changes

- Include purchases identified by synchronized ERP titles when calculating `lastPurchaseDate`.
- Use the first title issue date for each ERP order and follow the churn feature computation's precedence for overlapping order numbers.
- Keep the stored risk bands, 12-month revenue calculation, and outreach workflow outside this correction.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `churn-risk`: Include ERP-invoiced purchases in the date reported by the risk list.

## Impact

- **API:** The existing nullable `lastPurchaseDate` field includes ERP-invoiced purchases. Its format and endpoint are unchanged.
- **Database:** Read existing order references and issue dates. No migration or backfill is required.
- **Security and observability:** The endpoint uses the existing authorization and logging.
- **Documentation:** Update the specification and record the correction in the change summary.
