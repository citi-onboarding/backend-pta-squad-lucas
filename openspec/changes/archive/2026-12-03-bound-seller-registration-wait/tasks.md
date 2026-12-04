## 1. SDD

- [x] 1.1 Confirm the seller registration behavior for short and sustained portfolio contention.
- [x] 1.2 Validate the change with `openspec validate bound-seller-registration-wait --strict`.

## 2. Red

- [x] 2.1 Exercise seller registration through the HTTP app with a disposable PostgreSQL database. Use the existing concurrency fixture to show that a short overlap still succeeds, and that sustained contention returns `503`, leaves no account or invitation from the attempt, and allows a later retry.
- [x] 2.2 Assert that the generated OpenAPI operation for `POST /api/v1/users` documents the temporary-contention Problem Details response.
- [x] 2.3 Run the focused tests, record the expected failures and get confirmation for Green.

## 3. Green

- [x] 3.1 Bound the registration lock wait and classify the expected database timeout after rollback. Map the distinct outcome to a safe `503` and regenerate OpenAPI.
- [x] 3.2 Repeat the focused tests, including the existing short-overlap, conflict and rollback cases, and get confirmation for Refactor.

## 4. Refactor

- [x] 4.1 Review the treatment of the lock and error boundary. The owner accepted proceeding with unit coverage and waived production refactoring.

## 5. Consolidation

- [x] 5.1 Run `pnpm format:check`, `pnpm verify`, `pnpm test:coverage`, `pnpm test:integration`, `pnpm build`, and strict OpenSpec validation.
- [x] 5.2 Document the verified outcomes in the change summary and update the proposed portfolio ADR. Prepare the review evidence for PR #18.
