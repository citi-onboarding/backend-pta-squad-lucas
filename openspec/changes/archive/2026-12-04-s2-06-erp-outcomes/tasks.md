## 1. SDD

- [x] 1.1 Review this change with João and the web executor, and settle the shared `reasons` contract in design.md "API payloads".
- [x] 1.2 Confirm the open risks about replay, key retention and listing visibility with the ERP owner, or record them as accepted.

## 2. Red

- [x] 2.1 Write the developer-authored unit tests for `src/shared/erp/erp-orders.ts`: 3 attempts with the same body and key, wait of `min(Retry-After or backoff, 500 ms)`, no attempt without `canPost`, no redirect, no body or key in logs, classification of 201, 422, 400, 401, 409, 429/503 with and without an ambiguous attempt, network error, timeout and invalid 2xx body.
- [x] 2.2 Write unit tests for the reasons mapping: `cliente`, `itens[N].produto`, `itens.N.produto`, `quantidade`, `itens`, missing index, unknown field, duplicates, missing `erros`, unreadable body, and discarded `mensagem`.
- [x] 2.3 Write integration tests in `src/app/create-app-order-send.integration.test.ts`: transient failure then acceptance with one ERP order, 422 returning to `DRAFT` with history and reasons, resend after adjusting, 400/401 as not created, 409 as uncertain, complete empty listing followed by a resend with the same key, price change during that resend, no budget for the resend, incomplete listing without POST, concurrent sends and stale-lease recovery with the exact POST count.
- [x] 2.4 Run the focused tests, report the expected failures with the cause of each group, and obtain confirmation to start Green.

## 3. Green

- [x] 3.1 Return the classified POST result from the adapter with the retry loop and the Zod-validated problem body.
- [x] 3.2 Add the reasons mapping and the `order-erp-refused` outcome, history reason and fenced finalization that clears the marker.
- [x] 3.3 Handle not-created and uncertain finalizations and the resend after a complete empty consultation in the send service.
- [x] 3.4 Extend the Zod schemas, the 409 problem mapping and the OpenAPI definitions, and regenerate `openapi.json`.
- [x] 3.5 Pass the focused tests, review the diff and obtain confirmation for the Refactor checkpoint.

## 4. Refactor

- [x] 4.1 Review the adapter and service structure, error mapping and shared ERP retry code without changing behavior.
- [x] 4.2 Repeat the affected tests and review the evidence.

## 5. Consolidation

- [x] 5.1 Update ADR-0013 (still `Proposed`) with the retry, classification and resend policy and the risks of this design, keeping `docs/adr/README.md` consistent.
- [x] 5.2 Write `docs/changes/s2-06-erp-outcomes.md` from `docs/templates/change.md` and update `docs/changes/README.md`.
- [x] 5.3 Run `pnpm format:check`, `pnpm verify`, `pnpm test:coverage`, `pnpm build` and `pnpm test:integration`, and record the typecheck and `openspec validate s2-06-erp-outcomes --strict` results.
- [x] 5.4 Run the duplicate-send integration test in verbose mode and keep its output as evidence for the PR, with the exact POST count.
- [x] 5.5 Confirm `openapi.json` matches the regenerated contract and the web change mirrors it.
- [x] 5.6 Follow the spec synchronization and archive checkpoints, with explicit confirmation immediately before archiving.
