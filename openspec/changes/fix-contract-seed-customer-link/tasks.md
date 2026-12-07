## 1. Specification

- [x] 1.1 Write the proposal and the delta of the "Client contract seed" requirement (pull request #6 review, finding F-01).
- [x] 1.2 Run `openspec validate fix-contract-seed-customer-link --strict --no-interactive`.
  - `Change 'fix-contract-seed-customer-link' is valid`.

## 2. Red

- [x] 2.1 Add seed integration tests for a customer synchronized under another code and for a prototype code that belongs to another CNPJ, give the existing synchronized-customer test the matching CNPJ, and confirm the new tests fail on their assertions.
  - `2 failed | 3 passed (5)`: `expected 'C0032' to be 'C0028'` and `promise resolved "undefined" instead of rejecting`.

## 3. Green

- [x] 3.1 Change `prisma/seed-contracts.ts` to find the customer by CNPJ first, create it with the prototype code only when missing, and refuse a code owned by another CNPJ inside one transaction, until the seed tests pass.
  - Confirmed by Lucas before Green. Contract integration tests -> `11 passed`, without changing the tests.

## 4. Refactor and closure

- [x] 4.1 Refactor or dispense, rerun the seed tests and `pnpm verify`.
  - Refactor dispensed by Lucas. `pnpm verify`: 347 unit, 3 architecture, OpenSpec 19/19 (the local `openapi:check` differs only by CRLF; the regenerated file matches the committed one). `pnpm test:integration` -> `198 passed`. `pnpm build` passed.
- [x] 4.2 Write `docs/changes/fix-contract-seed-customer-link.md` from the template and update the change index.
