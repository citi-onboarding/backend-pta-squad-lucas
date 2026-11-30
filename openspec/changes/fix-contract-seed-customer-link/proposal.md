## Why

The contract seed links each contract to its customer by the ERP code copied from the prototype, although it also has each customer's CNPJ. The codes are not verified against the ERP, and the repository already disagrees about one of them: Construtora Maracatu (CNPJ 85320070000180) is C0032 in the seed and C0028 in the historical pipeline tests. On a database synchronized from the ERP, a wrong code silently shows a contract under another customer's name (pull request #6 review, finding F-01).

## What Changes

- The seed links a contract to the customer that already has the contract's CNPJ, whatever its ERP code.
- When no customer has that CNPJ, the seed creates the customer with the prototype code, as before.
- When the prototype code already belongs to a customer with a different CNPJ, the seed stops with an error that names the code and the contract, and writes nothing for that run.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `contract-list`: the "Client contract seed" requirement identifies the customer by CNPJ first and refuses a code that belongs to another CNPJ.

## Impact

- `prisma/seed-contracts.ts` and its integration test.
- No API, schema or migration change. Running the seed on a database where the ERP already has these customers links the contracts to the synchronized rows.
