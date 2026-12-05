## 1. SDD

- [x] 1.1 Review the proposal, the modified dispatch requirement, the added rate limit requirement and the deferred credit block decision.

## 2. Red

- [x] 2.1 Write the tests before production code. In `src/shared/erp/erp-orders.test.ts`, assert that a network error followed by a 400 or 401 is uncertain.
- [x] 2.2 In `src/app/create-app-order-send.integration.test.ts`, assert that a network error followed by a 401 leaves `SEND_ERROR` with `order-send-uncertain`, the marker kept and `reconcile`, and that the next send consults the listing before any POST.
- [x] 2.3 In the same file, with the send limit enabled, assert the 429 problem, `Retry-After`, no ERP request and unchanged order and history for the eleventh request, and that status reads and another seller are unaffected. Assert that the OpenAPI document lists the 429 response.
- [x] 2.4 Run the focused tests and capture the failures before changing production code.

## 3. Green

- [x] 3.1 Classify a 400 or 401 after an ambiguous attempt as uncertain in the ERP adapter.
- [x] 3.2 Build the per-user send limiter in application composition, inject it into the orders router for `POST /:id/send` and document the 429 response. Regenerate `openapi.json`.
- [x] 3.3 Rerun the Red scenarios.

## 4. Refactor

- [x] 4.1 Review the changed code for duplication and rerun the focused tests after any refactoring.

## 5. Consolidation

- [x] 5.1 Run format, verify, coverage, the order integration tests, strict OpenSpec validation and the build.
- [x] 5.2 Write `docs/changes/s2-06-fix-review-findings.md`, including the deferred credit block transition.
- [ ] 5.3 Synchronize the specification and archive after explicit approval.
