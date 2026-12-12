---
change_id: fix-churn-risk-last-purchase
date: 2026-12-11
status: in-progress
owners: [Gabriel Stamford]
tags: [churn-risk, erp]
related_adrs: [ADR-0006, ADR-0014]
openspec_change: openspec/changes/fix-churn-risk-last-purchase/
---

# Include ERP-invoiced purchases in the churn-risk list

## Objective

Report the latest purchase for at-risk customers whose more recent orders were
invoiced in the ERP and represented in the portal only by synchronized titles.

## Change made

The list query groups ERP titles by order number and uses the earliest issue date
within each order. For matching order numbers, it takes the date of an approved
or sent portal order first, then the date inferred from the ERP titles, then the
historical order date.

## Resulting behavior

- A later purchase invoiced directly in the ERP updates `lastPurchaseDate`.
- Additional titles for an order retain the date of its first issue.
- When the only eligible purchase is a historical or portal order, the list
  still reports that date. With no eligible purchase, the list returns `null`.

## Impact

The existing endpoint and date field keep their schema. The correction reads
existing data and requires no migration, backfill, or model recalculation.

## Validations executed

| Check                                                                                                                                                                                                   | Result                                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `node node_modules/vitest/vitest.mjs run --config vitest.integration.config.ts src/app/create-app-churn-risk.integration.test.ts` with the database setup redirected to a temporary PostgreSQL database | The new scenario first returned `2026-09-14` and failed. After the fix, all five focused tests passed.                                                |
| Integration suite with isolated PostgreSQL 17 test databases migrated from the repository                                                                                                               | 42 files and 923 tests passed. The two suites that create their own Docker containers were excluded because Docker was inaccessible in this session.  |
| `node node_modules/vitest/vitest.mjs run --coverage --exclude '**/*.integration.test.ts' --maxWorkers 3`                                                                                                | 81 files and 1,559 tests passed, including architecture tests. Configured statement coverage reached 98.76%.                                          |
| `node node_modules/typescript/bin/tsc --noEmit` and `node node_modules/typescript/bin/tsc -p tsconfig.build.json`                                                                                       | Typecheck and build passed.                                                                                                                           |
| `node node_modules/eslint/bin/eslint.js .` with temporary test setup files ignored                                                                                                                      | Passed.                                                                                                                                               |
| `node node_modules/prettier/bin/prettier.cjs --check --end-of-line auto .` and `git diff --check`                                                                                                       | Passed.                                                                                                                                               |
| `node node_modules/@fission-ai/openspec/bin/openspec.js validate --all --strict --no-interactive`                                                                                                       | 43 items passed.                                                                                                                                      |
| `node --import tsx scripts/check-openapi.ts`                                                                                                                                                            | The Windows checkout used CRLF. A fresh generation matched the Git version byte for byte and matched the checkout after normalizing its line endings. |
| `node scripts/check-agent-skills.mjs`                                                                                                                                                                   | Passed.                                                                                                                                               |

## Related artifacts

- OpenSpec change: `openspec/changes/fix-churn-risk-last-purchase/`
- [ADR-0006](../adr/0006-historical-data-pipeline.md) and [ADR-0014](../adr/0014-churn-risk-model.md)
- New ADR: Not applicable. The query follows the sources and precedence already
  documented for the churn pipeline and introduces no architectural decision.

## Usage

Open **Clientes em risco** and check **Última compra**, or read
`lastPurchaseDate` from `GET /api/v1/churn-risk`.

## Implementation notes

The archived S3-01 specification must exist before this delta is archived
because it updates a requirement from that change.
