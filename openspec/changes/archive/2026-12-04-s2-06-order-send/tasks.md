## 1. SDD

- [x] 1.1 Define the order send, status and history requirements and the provisional ERP recovery policy.
- [x] 1.2 Review revision, price confirmation, progress and Problem Details contracts with the web implementation.

## 2. Red

- [x] 2.1 Write API tests for actor access, seller assignment, draft revisions, validated responses and API documentation.
- [x] 2.2 Write ERP-adapter and use-case tests for item limits, missing and inactive products, offsetting price changes, repeated or stale confirmation, current ERP credit and bounded, unavailable verification.
- [x] 2.3 Write PostgreSQL integration tests for atomic draft creation history, rollback, chronology, legacy orders, concurrent submission and overlapping item saves.
- [x] 2.4 Write restart, lease and recovery tests for dispatch markers, stale attempt fencing, pre-dispatch resubmission, ambiguous outcomes, reconciliation matches or incomplete reads, and differing accepted prices. Assert the exact ERP POST count and key retention.
- [x] 2.5 Run focused tests, report the expected failures with the cause for each group, and obtain confirmation to start Green.

## 3. Green

- [x] 3.1 Add the migration, draft revision, status state and persistent order history with transactional writes.
- [x] 3.2 Add the send-specific ERP read and post operations and reuse the current credit policy with the shared deadline.
- [x] 3.3 Add the claim, price review, dispatch and recovery transitions. Preserve the provisional consult-only rule after possible dispatch.
- [x] 3.4 Wire the authenticated API, validate responses, regenerate OpenAPI and pass the focused tests.
- [x] 3.5 Review the Green diff and obtain confirmation for the Refactor checkpoint.

## 4. Refactor

- [x] 4.1 Review transaction boundaries, error mapping and the dependencies shared with ERP sync. Apply any accepted behavior-preserving improvements.
- [x] 4.2 Repeat affected tests and review the evidence.

## 5. ERP contract alignment

- [x] 5.1 Record the ERP owner decisions in the proposal, specs and design.
- [x] 5.2 Write Red tests for portal ID identity, unordered team lookup and atomic acceptance price history.
- [x] 5.3 Apply the identity and history changes, regenerate artifacts and repeat the focused tests.
- [x] 5.4 Review the contract adjustment and record the TDD checkpoints.

## 6. Consolidation

- [x] 6.1 Run `pnpm format:check`, `pnpm verify`, `pnpm test:coverage`, `pnpm build`, `pnpm test:integration` and `pnpm test:container`. Record the typecheck and strict OpenSpec validation results.
- [x] 6.2 Verify the concurrency and recovery evidence with the simulated ERP and record the exact POST count for the PR.
- [x] 6.3 Verify the merged S2-04 base when available, write the change summary and proposed ADR, and follow the spec synchronization and archive checkpoints.
