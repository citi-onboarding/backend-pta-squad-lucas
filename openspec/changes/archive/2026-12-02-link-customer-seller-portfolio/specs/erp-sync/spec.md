## MODIFIED Requirements

### Requirement: Running twice never duplicates data

Records MUST be matched by their unique ERP code (customer and product code, receivable
title number). A record that already exists MUST have its ERP fields updated only when
at least one of those fields differs. A record that does not exist MUST be created. The number
of records changed MUST count records created or updated from the ERP data. Portfolio
reconciliation MUST also run when no ERP fields changed. Writing a derived seller link
on its own MUST NOT increment the ERP records-changed count.

#### Scenario: Second run with the same ERP data

- **WHEN** a successful run is followed by another run and the ERP data did not change
- **THEN** the second run ends as `SUCCESS`, the number of customers, products, and receivables in the database is the same as after the first run, and the second run reports 0 records changed

#### Scenario: A record changed in the ERP

- **WHEN** the ERP now sends a customer with a different credit limit and every other record is unchanged
- **THEN** the run updates that customer only, the database keeps one row for that customer, and the run reports 1 record changed

#### Scenario: A receivable is paid in the ERP

- **WHEN** a stored `OPEN` receivable is sent by the ERP as `PAGO` with a payment date
- **THEN** the stored receivable becomes `PAID` with that payment date and no second row is created

#### Scenario: A derived customer link changes without an ERP update

- **WHEN** the ERP returns the same records and an existing customer receives its missing seller link
- **THEN** the sync stores the link and reports 0 ERP records changed
