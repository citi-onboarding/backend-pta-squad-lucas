## 1. SDD

- [x] 1.1 Proposal, design and the `churn-feature-computation` delta spec.

## 2. Red

- [x] 2.1 Developer writes the tests in `data/tests/test_churn_features.py` (`TestErpInvoicedTitlesAreOrders`): recency after the spreadsheets, installments as one order, one order across sources.
- [x] 2.2 Run them and confirm they fail.

## 3. Green

- [x] 3.1 `ReceivableInput.order_number`, read from `receivables.erp_order_number`.
- [x] 3.2 `unify_invoiced_orders` groups the ERP titles by order.
- [x] 3.3 Run the data tests until they pass.

## 4. Refactor

- [x] 4.1 Not applicable: the change is one grouping step.

## 5. Consolidation

- [x] 5.1 Change summary and index.
- [x] 5.2 `pnpm verify`, `prettier --check`, `openspec validate --all --strict`.
- [ ] 5.3 After deploy, recalculate `churn_features` and `churn_risks` in production.
