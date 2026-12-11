## 1. SDD

- [x] 1.1 Confirm the ERP `cliente` filter with a real call and record it in design.md
- [x] 1.2 Write proposal, `customer-refresh` delta spec, design and tasks
- [x] 1.3 Run `pnpm spec:validate` (strict)

## 2. Red

- [x] 2.1 Developer writes the tests before production code: OpenAPI contract of the refresh route and of `erpRefreshedAt` in the card (`customers.openapi.test.ts`)
- [x] 2.2 Unit tests of the refresh service: ERP error mapping (503/502), code mismatch, invalid receivable, joined simultaneous refreshes, no ERP call for refused callers (`customer-refresh.service.test.ts`)
- [x] 2.3 PostgreSQL integration tests through HTTP with a fake ERP: update and credit recompute, paid receivable, ERP down changes nothing, invalid data changes nothing, portfolio and roles, simultaneous refreshes, refresh time on the card, newer stored data kept (`create-app-customer-refresh.integration.test.ts`)
- [x] 2.4 Synchronization integration tests: records the read time on every read customer, keeps a customer refreshed after the run started (`erp-sync.integration.test.ts`)
- [x] 2.5 Run the narrowest commands and record the failing output

## 3. Green

- [x] 3.1 Additive migration and Prisma field `erpRefreshedAt`
- [x] 3.2 Extract `customerFromErp` and `receivableFromErp` to `src/shared/erp/erp-records.ts` and use them in the synchronization
- [x] 3.3 Synchronization: pass read start and read codes to `applyChanges`; skip newer customers; stamp read time
- [x] 3.4 Card: `erpRefreshedAt` in schema, repository and service
- [x] 3.5 Refresh service, repository, router route, OpenAPI registration, app wiring with a dedicated ERP client
- [x] 3.6 Run the same commands and record the passing output

## 4. Refactor

- [x] 4.1 Simplify without behavior change; keep the tests green
- [x] 4.2 Regenerate `openapi.json` and run `pnpm openapi:check`

## 5. Consolidation

- [x] 5.1 Run `pnpm format:check`, `pnpm verify`, `pnpm test:coverage`, `pnpm build` and `pnpm test:integration`
- [x] 5.2 Write `docs/changes/s3-09-customer-refresh.md` and evaluate the ADR
- [x] 5.3 Run `openspec validate s3-09-customer-refresh --strict`
