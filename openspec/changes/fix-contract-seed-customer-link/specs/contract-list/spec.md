## MODIFIED Requirements

### Requirement: Client contract seed

The system SHALL provide an idempotent seed with the six client contracts: CF-2025-011 (C0091), CF-2025-014 (C0032), CF-2025-019 (C0093), CF-2026-002 (C0010), CF-2026-005 (C0107) and CF-2025-016 (C0014), with the terms read from the signed documents. The codes are the prototype codes and are used only to create a customer that does not exist yet. Each contract MUST be linked to the customer that has the contract's CNPJ when one exists; otherwise the customer MUST be created with the listed code. When the listed code already belongs to a customer with a different CNPJ, the seed MUST fail with an error naming the code and the contract, and MUST NOT create or change any contract or customer in that run. Running the seed again MUST NOT duplicate contracts or customers and MUST NOT overwrite customer data already synchronized from the ERP. The minimum monthly volume MUST be stored in whole cents. For CF-2025-016 the seed MUST hold the terms after the first amendment: end date 2027-05-15 and minimum volume R$ 55.000,00.

#### Scenario: Seed on an empty database

- **GIVEN** a database without contracts or customers
- **WHEN** the seed runs
- **THEN** exactly six contracts exist, each linked to a customer created with the code listed above, with `minVolumeCents` 7000000 for CF-2025-011 and 5500000 for CF-2025-016

#### Scenario: Seed runs twice

- **GIVEN** a database where the seed already ran
- **WHEN** the seed runs again
- **THEN** there are still six contracts and one customer per contract

#### Scenario: Customer already synchronized

- **GIVEN** customer C0091 already exists with data from the ERP and the CNPJ of CF-2025-011
- **WHEN** the seed runs
- **THEN** the customer keeps its ERP data and the contract CF-2025-011 is linked to it

#### Scenario: Customer synchronized under another code

- **GIVEN** the ERP synchronized the customer with the CNPJ of CF-2025-014 (85320070000180) under code C0028
- **WHEN** the seed runs
- **THEN** CF-2025-014 is linked to customer C0028 and no customer C0032 is created

#### Scenario: Prototype code belongs to another CNPJ

- **GIVEN** customer C0032 exists with a CNPJ different from that of CF-2025-014, and no customer has the CNPJ of CF-2025-014
- **WHEN** the seed runs
- **THEN** the seed fails with an error naming C0032 and CF-2025-014, and no contract or customer is created or changed
