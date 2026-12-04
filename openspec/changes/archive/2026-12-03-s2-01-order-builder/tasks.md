## 1. SDD

- [x] 1.1 Review the draft schema, error types and edit-to-send boundary. João approved the current contract as the incoming S2-04 owner.
- [x] 1.2 Apply the agreed replay rules and run `openspec validate s2-01-order-builder --strict`. The owner authorized an initial fixture-based Red while review was pending.
- [ ] 1.3 Confirm the customer handoff and portfolio dependency with S2-02.

## 2. Red

- [x] 2.1 Write failing order item tests for unique products, the 50-item boundary, invalid quantities, removal, price snapshots, totals and overflow.
- [x] 2.2 Write failing HTTP and database tests for seller access, portfolio isolation, retry and concurrent creation, independent drafts, list and read, active product search, atomic replacement, and protection against writes after submission starts. Include linked customers in the test fixtures and cover returned credit and the OpenAPI contract.
- [x] 2.3 Extend the creation replay tests for portfolio loss, an inactive customer and an order outside `DRAFT`.
- [x] 2.4 Run the narrowest new tests first, record the expected failures and obtain confirmation for Green.

## 3. Green

- [x] 3.1 Implement the orders module and transactional persistence. Reuse the seller role guard and available-credit calculation.
- [x] 3.2 Wire the orders and catalog HTTP operations and validate inputs and responses. Generate OpenAPI and check its authenticated routes and problem responses.
- [x] 3.3 Run the Red tests and relevant integration tests, report the result and obtain the owner's decision on Refactor.

## 4. Refactor

- [x] 4.1 Review the diff for simpler boundaries or duplication. The owner waived a separate production refactor and approved consolidation.

## 5. Consolidation

- [x] 5.1 Run `pnpm format:check`, `pnpm verify`, `pnpm test:coverage`, `pnpm build`, `pnpm test:integration` and strict OpenSpec validation.
- [x] 5.2 Verify the published schema against the web builder, record the existing scope of the available-credit calculation, and write the change summary and draft identity and edit-to-send ADR.
