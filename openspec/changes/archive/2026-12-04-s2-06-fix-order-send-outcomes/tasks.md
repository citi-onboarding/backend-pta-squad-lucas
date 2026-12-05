## 1. SDD

- [x] 1.1 Review the proposal, regression scenario and implementation scope.

## 2. Red

- [x] 2.1 Add a regression in `src/shared/erp/erp-orders.test.ts` for a 202 with a matching body and verify the adapter reports uncertainty. Exercise the persisted uncertain state in `src/app/create-app-order-send.integration.test.ts`.
- [x] 2.2 Capture the failing behavior before changing production code.

## 3. Green

- [x] 3.1 Restrict acceptance to HTTP 201 at the ERP adapter and rerun the Red scenarios.

## 4. Refactor

- [x] 4.1 Review the changed code for unnecessary branching and rerun the focused tests after any refactoring.

## 5. Consolidation

- [x] 5.1 Run format, verify, coverage, strict OpenSpec validation, the build and the order integration and migration smoke gates required for the S2-06 PR.
- [x] 5.2 Write the change summary and refresh the S2-06 PR evidence.
- [x] 5.3 Synchronize the specification and archive after approval.
