Every phase ends with an explicit stop. Before each stop, explain the next phase in Portuguese and wait for the user's confirmation (AGENTS.md, TDD flow). Record the command and its output for each Red, Green and Refactor step, for the pull request. Integration tests run with `pnpm exec vitest run --config vitest.integration.config.ts <file>`.

## 1. SDD — Specification

- [x] 1.1 Read AGENTS.md, CONTRIBUTING.md, the orders module, ADR-0009, ADR-0010, the s2-06-order-send change and its change document, the `Order` and `OrderStatusHistory` models and the S2-02 customers module (branch `S2-02-customer-search`)
- [x] 1.2 Write `proposal.md`, `design.md`, `specs/order-tracking/spec.md` and this task list, and run `pnpm exec openspec validate s2-09-my-orders --strict --no-interactive`
- [x] 1.3 Put assumptions A1 to A9, conflicts K1 to K5 and open questions Q1 to Q5 of `design.md` to the user (A1 to A9 accepted; Q1 to Q5 recorded as decisions in `design.md` on 2026-12-05; no scenario changed)
- [x] 1.4 STOP: the developer commits the specification; explain cycle 1 Red in Portuguese and wait for confirmation

## 2. Cycle 1 — Access and authorship scope (RN-08)

- [x] 2.1 Red: the developer writes the tests before any production code, in `src/app/create-app-order-tracking.integration.test.ts` (the whole app, real sessions and PostgreSQL, like `create-app-orders.integration.test.ts`):
  - "Order tracking access by role": `401` without a session, `403` for `FINANCE` and `ADMIN` on both routes, `200` for `SELLER` and `MANAGER`
  - every scenario of "Orders are limited to the user who created them", with orders arranged directly in the database (legacy rows without a creator inserted in SQL), and one draft created through `POST /api/v1/orders`
  - "The list path is not read as an order ID" and "Draft list and draft read unchanged"
- [x] 2.2 Run the new test file and record that each new test fails on its assertion (status code or body), not on an import, a typo or the test setup; record which coexistence tests already pass (guards, not Red evidence) (`pnpm exec vitest run --config vitest.integration.config.ts src/app/create-app-order-tracking.integration.test.ts`: 16 tests, 12 failed on assertions, 4 guards passed: `401` without a session, `403` for `FINANCE`, `403` for `ADMIN`, and the unchanged draft list and draft read)
- [x] 2.3 STOP: explain the Green phase in Portuguese and wait for confirmation
- [x] 2.4 Green: add minimal `order-tracking.schemas.ts`, `order-tracking.repository.ts` (ownership predicate of design D3 in every `where`), `order-tracking.service.ts` (shared `404`) and the two routes in `orders.router.ts`, registered before `/:id/send` and `/:id`; inject the service from `src/app/create-app.ts`; run the cycle 1 tests and record that they pass (16 of 16; `create-app-orders` and `create-app-order-send` integration tests 207 of 207)
- [x] 2.5 STOP: explain the Refactor phase in Portuguese and wait for confirmation
- [x] 2.6 Refactor without changing behavior; run the cycle 1 tests, the existing `create-app-orders.integration.test.ts` and `create-app-order-send.integration.test.ts`, `pnpm typecheck`, `pnpm lint` and `pnpm test:architecture`, and record that they stay green (one `notFound()` in `not-found.ts`; owner rule typed and combined with `AND`; cycle 1 16 of 16, drafts and send 207 of 207, `pnpm test` 696 of 696, typecheck, architecture and eslint on the touched files exit 0)
- [x] 2.7 STOP: explain cycle 2 Red in Portuguese and wait for confirmation

## 3. Cycle 2 — List content, filters and pages

- [x] 3.1 Red: the developer writes the tests for "Order list content and order", "Order list filters" and "Order list pages" in the same integration file, and the list part of `src/modules/orders/order-tracking.openapi.test.ts` (path, `customerId`, `status` and `cursor` parameters, response fields, `200`, `400`, `401`, `403`)
- [x] 3.2 Run the new tests and record that they fail for the expected reasons (integration file: 37 tests, the 21 new ones fail on assertions and the 16 of cycle 1 pass; `pnpm exec vitest run src/modules/orders/order-tracking.openapi.test.ts`: 3 of 3 fail on assertions; no new test passed before Green)
- [x] 3.3 STOP: explain the Green phase in Portuguese and wait for confirmation
- [x] 3.4 Green: list fields and total (design D5), ordering, filters, the keyset cursor and page size (design D4), `order-tracking.openapi.ts` imported from `orders.openapi.ts`, and `pnpm openapi:generate`; run the tests and record that they pass (integration file 37 of 37, OpenAPI test 3 of 3, drafts and send 207 of 207, `pnpm test` 699 of 699, lint, typecheck, architecture and `openapi:check` exit 0)
- [x] 3.5 STOP: explain the Refactor phase in Portuguese and wait for confirmation
- [x] 3.6 Refactor without changing behavior (cursor encoding in one place, page size as a named constant); run cycles 1 and 2 and `pnpm typecheck`, and record that they stay green (cursor in `order-cursor.ts` with a characterization test, `ORDER_PAGE_SIZE` and `trackedCustomerSchema`; integration file 37 of 37, drafts and send 207 of 207, `pnpm test` 707 of 707, lint, typecheck, architecture and `openapi:check` exit 0)
- [x] 3.7 STOP: explain cycle 3 Red in Portuguese and wait for confirmation

## 4. Cycle 3 — Detail, items and status history

- [x] 4.1 Red: the developer writes the tests for "Order detail content" and "Order status history with its actor" in the same integration file, and the detail part of the OpenAPI test (`GET /api/v1/orders/mine/{id}`, `200`, `400`, `401`, `403`, `404`, `actor` with `id` and `name`, nullable `previousStatus` and `reason`)
- [x] 4.2 Run the new tests and record that they fail for the expected reasons (integration file: 45 tests, 7 new ones fail on assertions, the new malformed-ID test is a guard and the 37 of cycles 1 and 2 pass; OpenAPI test: 4 new fail on assertions, 3 of cycle 2 pass)
- [x] 4.3 STOP: explain the Green phase in Portuguese and wait for confirmation
- [x] 4.4 Green: detail fields, items in product-code order, history ordered by time and recording order with the actor's name (design D6), OpenAPI detail path, and `pnpm openapi:generate`; run the tests and record that they pass (integration file 45 of 45, OpenAPI test 7 of 7, drafts and send 207 of 207, `pnpm test` 711 of 711, lint, typecheck, architecture and `openapi:check` exit 0)
- [x] 4.5 STOP: explain the Refactor phase in Portuguese and wait for confirmation
- [x] 4.6 Refactor without changing behavior; run every test of the feature and `pnpm typecheck`, and record that they stay green (one item query in `order-items-query.ts`; characterization test for the history sequence tie-break, which fails when the tie-break is removed; integration file 46 of 46, drafts and send 207 of 207, `pnpm test` 711 of 711, lint, typecheck, architecture and `openapi:check` exit 0)
- [x] 4.7 STOP: explain the Consolidation phase in Portuguese and wait for confirmation
- [x] 4.8 Fix found during Consolidation: a cursor dated in year `0000` passed validation and PostgreSQL refused it (`500`). Spec updated, Red (integration file: 47 tests, the new one failed with `expected 500 to be 400`), Green in `order-cursor.ts` (47 of 47, cursor and OpenAPI unit tests 15 of 15, drafts and send 207 of 207)

## 5. Consolidation and verification

- [x] 5.1 Run `pnpm exec prettier --check --end-of-line auto .`, `pnpm verify` (typecheck, lint, tests, architecture, `spec:validate`, `openapi:check`, skills check), `pnpm test:coverage`, `pnpm test:integration` and `pnpm build`, and `pnpm exec openspec validate s2-09-my-orders --strict --no-interactive`; record the output (prettier, `pnpm verify` with 711 tests, 3 architecture tests and spec validation 26 of 26, coverage 97.79% statements and 95.5% branches, `pnpm build` and `openspec validate --strict` exit 0; integration shards 105, 159 and 272 passed before the fix of 4.8, with the third shard rerun after an interruption; Node 24.22.1)
- [x] 5.2 Confirm that the new code writes no log line and that no response contains `createdById`, e-mail addresses or roles (no log call in the new code; the response properties of both routes in `openapi.json` hold no `createdById`, e-mail or role)
- [x] 5.3 Write `docs/changes/s2-09-my-orders.md` from `docs/templates/change.md`, update `docs/changes/README.md`, and record the ADR as `Not applicable` with the reason in design D9 (write one from `docs/templates/adr.md`, and update `docs/adr/README.md`, only if the squad lead asks) (written; ADR Not applicable)
- [x] 5.4 Prepare the pull request with assumptions A1 to A9, conflicts K1 to K5 and decisions Q1 to Q5 (text saved outside the repository; the pull request was not opened)
- [ ] 5.5 Ask the user for explicit confirmation before archiving the change

## 6. Correction review fixes

- [x] 6.1 SDD: merge `develop` (backend PR #27); for a seller, limit the tracking scope to customers of the current portfolio (decision Q1 revised in review); write ADR-0015 for the tracking scope (design D9); add the index of design D8
- [x] 6.2 Red: in `src/app/create-app-order-tracking.integration.test.ts`, the former seller no longer lists or reads an order after the customer moves, also for an order without a recorded creator; a manager keeps their order after a move; the recorded-creator test uses a customer of the creator's portfolio. Run the file and record the failures
- [x] 6.3 Green: add the portfolio condition for sellers to the ownership predicate; rerun the integration file
- [x] 6.4 Refactor: add the additive migration with the index on `orders (created_by_id, created_at DESC, id DESC)`; rerun the integration file
- [x] 6.5 Consolidation: run format, verify, coverage, build, the tracking, drafts and send integration files, `test:container` for the migration and strict validation; update `docs/changes/s2-09-my-orders.md`
