## Context

The risk list reads the latest purchase from eligible portal orders and historical invoice items. The churn feature pipeline also recognizes orders through synchronized ERP titles.

## Goals / Non-Goals

- Align the purchase date in the list with the model's order sources and precedence rules.
- Keep the change independent of risk scoring, revenue calculation, and storage.

## Decisions

- Extend the existing per-customer purchase lookup. Group the ERP titles by order number and use the earliest issue date within each order. Apply the existing purchase sources in the churn pipeline's precedence order before taking the latest date.
- Using the latest title issue date directly would report a later installment as a new purchase. Add an integration test with multiple installments to catch that case.

## Risks / Trade-offs

- The additional lookup uses the existing receivable customer index to limit grouping to the listed customer.
- The base churn-risk specification is in the active S3-01 change. Apply that specification before archiving this delta.

## Migration Plan

Deploy the backend change normally. The query reads existing data and can be rolled back by reverting the backend change.
