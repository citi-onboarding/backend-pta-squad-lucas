---
change_id: fix-contract-seed-customer-link
date: 2026-11-30
status: in-progress
owners: [João, Lucas]
tags: [contracts, seed, data-integrity]
related_adrs: []
openspec_change: openspec/changes/fix-contract-seed-customer-link/
---

# Link seeded contracts to customers by CNPJ

## Objective

The contract seed linked each contract to a customer by the ERP code copied from the prototype, which is not verified. A wrong code would silently show a contract under another customer's name on a database synchronized from the ERP (pull request #6 review, finding F-01).

## Change made

- `prisma/seed-contracts.ts` resolves each contract's customer by CNPJ first. Only when no customer has that CNPJ does it look at the prototype code: a free code creates the customer from the prototype data, and a code owned by another CNPJ stops the seed with an error naming the code and the contract.
- The whole seed runs in one transaction, so a refused code leaves no contract or customer behind.

## Resulting behavior

- On an empty database the seed creates the six customers and contracts, as before.
- When the ERP already synchronized a customer, the contract is linked to it whatever its code, and its data is not changed. Example: Construtora Maracatu (CNPJ 85320070000180) is C0032 in the prototype and C0028 in the historical pipeline tests; whichever the ERP has wins.
- When the prototype code belongs to a customer with another CNPJ and no customer has the contract's CNPJ, the seed fails with `Seed customer <code> for contract <number> belongs to another CNPJ.` and writes nothing.

## Impact

- No API, schema or migration change.
- Running the seed on a synchronized database can now fail loudly instead of attaching a contract to the wrong customer; the error names the code to check against the ERP.

## Validations executed

- `openspec validate fix-contract-seed-customer-link --strict --no-interactive` -> valid.
- Red: `vitest run --config vitest.integration.config.ts src/shared/database/seed-contracts.integration.test.ts` -> `2 failed | 3 passed (5)`, both on assertions.
- Green: contract integration tests -> `11 passed`.
- `pnpm typecheck`, `pnpm lint`, `pnpm verify` (347 unit, OpenSpec 19/19), `pnpm test:integration` (198 passed), `pnpm build`.

## Related artifacts

- Proposal: `openspec/changes/fix-contract-seed-customer-link/proposal.md`
- Specification: `openspec/changes/fix-contract-seed-customer-link/specs/contract-list/spec.md`
- Tasks: `openspec/changes/fix-contract-seed-customer-link/tasks.md`
- Review report of pull request #6 (finding F-01)

## Usage

Run the seed as before (`pnpm exec prisma db seed`). If it stops with "belongs to another CNPJ", check that customer's code in the ERP and correct the seed data.

## Implementation notes

- The six prototype codes are still not verified against the ERP; with this change a wrong code can no longer attach a contract to the wrong customer.
- The change stays active until it is archived with explicit confirmation.
