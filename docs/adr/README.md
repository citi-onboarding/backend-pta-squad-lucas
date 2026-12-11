# Architecture Decision Records

Architecture Decision Records capture consequential technical choices that future contributors need to understand.

## When to create an ADR

Create an ADR when a decision changes a durable system boundary or data contract, introduces a significant dependency or infrastructure provider, establishes a security/privacy/compatibility invariant, or resolves a recurring disagreement whose context would otherwise be lost.

Skip it for routine implementation details, formatting choices, or a local and reversible change without a real trade-off — record that instead in `docs/changes/<change-id>.md`, with `Not applicable` and the rationale. Always make this evaluation explicit in the change summary before archiving an OpenSpec change.

## Creating an ADR

1. Copy `docs/templates/adr.md`.
2. Assign the next sequential four-digit number with a kebab-case title (e.g. `0001-authentication-strategy.md`).
3. Link the ADR to its OpenSpec change and change summary when applicable.
4. Complete every mandatory section; use `Not applicable` instead of removing one.

## Status and lifecycle

`Proposed` → `Accepted` (or `Rejected`). An accepted ADR can later become `Deprecated` or `Superseded`. Never rewrite an accepted ADR to erase history — create a new one and link both records instead.

## Index

| Number | Title                                                                                                                                                                     | Status   | Superseded by |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | ------------- |
| 0023   | [The historical load records a per-run file summary and the original row of each issue](0023-historical-load-records-per-run-file-summary.md)                             | Proposed | —             |
| 0022   | [A credit-blocked order stays a draft until forwarded, and the approval is read from the status history](0022-finance-approval-state-model.md)                            | Proposed | —             |
| 0021   | [List exports are Excel files written with `exceljs` behind one shared function](0021-excel-exports-with-exceljs.md)                                                      | Proposed | —             |
| 0020   | [Record when each customer's ERP data was read, and never let older ERP data replace newer](0020-record-customer-erp-read-time-and-never-store-older-data.md)             | Proposed | —             |
| 0019   | [The weekly churn recalculation runs as a Railway cron service next to the database](0019-weekly-churn-recalculation-as-railway-cron.md)                                  | Accepted | —             |
| 0018   | [Record each triage agent run, without document content, and estimate its cost](0018-record-triage-agent-runs.md)                                                         | Accepted | —             |
| 0017   | [Triage proposes order drafts and code links lines to the catalog](0017-triage-proposes-and-code-links-the-catalog.md)                                                    | Proposed | —             |
| 0016   | [Contract days and the notice deadline live in `src/shared`, and a term in months ends the day before its anniversary](0016-shared-contract-days-and-end-of-term-rule.md) | Proposed | —             |
| 0015   | [Order tracking follows authorship within the current portfolio](0015-order-tracking-authorship-within-portfolio.md)                                                      | Proposed | —             |
| 0013   | [Retry, classify and reconcile ERP order submissions](0013-reconcile-uncertain-erp-order-submissions.md)                                                                  | Proposed | —             |
| 0014   | [Churn risk prediction model, risk-band thresholds, and weekly recalculation architecture](0014-churn-risk-model.md)                                                      | Proposed | —             |
| 0012   | [Document triage agent architecture](0012-document-triage-agent-architecture.md)                                                                                          | Proposed | —             |
| 0011   | [Authorize submission only on a completed current ERP credit check](0011-authorize-submission-on-completed-erp-credit-check.md)                                           | Proposed | —             |
| 0010   | [Separate draft authorship from seller assignment](0010-separate-draft-authorship-from-seller-assignment.md)                                                              | Proposed | —             |
| 0009   | [Draft order identity and edit-to-send boundary](0009-draft-order-identity-and-edit-to-send-boundary.md)                                                                  | Proposed | —             |
| 0008   | [Reconcile customer portfolio authorization in one transaction](0008-customer-portfolio-authorization.md)                                                                 | Proposed | —             |
| 0001   | Sprint 1 data model                                                                                                                                                       | Accepted | —             |
| 0002   | [ERP API access contract, retry policy, and error handling](0002-erp-api-access.md)                                                                                       | Proposed | —             |
| 0003   | [ERP synchronization strategy and run results](0003-erp-sync-strategy.md)                                                                                                 | Proposed | —             |
| 0004   | Opaque session tokens for authentication, delivered per client                                                                                                            | Proposed | —             |
| 0005   | [Account activation through invitations, with an optional password and a digest-only token](0005-invitation-based-account-activation.md)                                  | Proposed | —             |
| 0006   | [Historical data ingestion pipeline in Python with pandas](0006-historical-data-pipeline.md)                                                                              | Proposed | —             |
| 0007   | [Contract days are read as UTC calendar days and the query day is counted in America/Recife](0007-contract-day-time-zone-convention.md)                                   | Proposed | —             |

<!--
Add one row per ADR, newest first.
Status values: Proposed · Accepted · Rejected · Deprecated · Superseded
Leave "Superseded by" as — unless the ADR was replaced.
-->
