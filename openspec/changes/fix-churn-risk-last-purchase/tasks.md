## 1. SDD

- [x] 1.1 Specify the ERP purchase date and order precedence for the churn-risk list.

## 2. Red

- [x] 2.1 Add an integration regression for an ERP-invoiced purchase with two titles and no portal order.
- [x] 2.2 Confirm the current endpoint returns the older historical purchase date.

The focused PostgreSQL test returned `2026-09-14` and expected `2026-10-12`
for `lastPurchaseDate` (1 failed, 4 skipped). The test ran against a temporary
local PostgreSQL database with the repository migrations because Docker was
unavailable to Testcontainers.

## 3. Green

- [x] 3.1 Include ERP-invoiced purchases in the list query and preserve the order-number precedence.
- [x] 3.2 Run the focused PostgreSQL tests.

All five churn-risk integration tests passed against the temporary local
PostgreSQL database. A read-only check on the local development data returned
`2026-10-12` for customer `C0041`.

## 4. Refactor

- [x] 4.1 Review the query structure and rerun the focused tests.

The query groups ERP titles once per listed customer and reuses the result for
order precedence. The wider PostgreSQL run passed all five churn-risk tests.

## 5. Consolidation

- [x] 5.1 Run typecheck, build, coverage, lint, format, and strict OpenSpec validation. Verify the generated OpenAPI document and run the PostgreSQL suites that use the shared setup.
- [x] 5.2 Record the correction and its verification in the change summary.
- [ ] 5.3 Run the two remaining integration suites with Docker available.

The PostgreSQL run passed 923 tests in 42 suites. The standard Docker setup
was unavailable for the example-item and ERP-code uniqueness suites.
