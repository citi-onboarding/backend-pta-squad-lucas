## Purpose

Lets an authorized user bring one customer's registration and receivables up to date from the ERP on demand, and shows on the customer card when that customer's ERP data was last read.

## ADDED Requirements

### Requirement: Refresh one customer from the ERP

The system SHALL offer `POST /api/v1/customers/{id}/refresh` without a request body. It MUST read from the ERP, at request time, the registration of that customer and every receivable of that customer, store them, and answer `200` with the complete customer card (the same fields as `GET /api/v1/customers/{id}`) built from the stored data after the write. The available credit MUST be computed by the existing available-credit rule (RN-01).

#### Scenario: Registration and receivables are updated and the credit recomputed

- **WHEN** a manager refreshes a stored customer whose ERP registration now has a different credit limit, name and status, and whose ERP receivables include one that is not stored yet
- **THEN** the response is `200` with the card showing the new name, status and credit limit
- **AND** the new receivable is stored and counted in the open amount
- **AND** the available credit equals the new limit minus every unpaid receivable

#### Scenario: A receivable paid in the ERP stops counting as open

- **WHEN** a stored receivable of the customer is open and the ERP now reports it as paid
- **THEN** after the refresh the receivable is stored as paid
- **AND** it is no longer part of the open or overdue amounts, nor deducted from the available credit

#### Scenario: Stored receivables the ERP no longer returns are kept

- **WHEN** a stored receivable of the customer is absent from the ERP receivables of that customer
- **THEN** the refresh keeps it unchanged

### Requirement: A failed ERP read changes nothing

The system MUST read and validate the customer and all of its receivables before writing anything, and MUST write the customer and its receivables in one transaction. When the ERP read fails, the system MUST NOT write or delete any data and MUST answer an RFC 9457 Problem Details without internal details: `503` when the ERP is unavailable (timeout, no response, rate limit still exceeded after the client's retries, or a 5xx status), and `502` when the ERP answers something that cannot be used (another error status, a body that does not match the documented contract, a customer code different from the requested one, or a receivable of another customer).

#### Scenario: The ERP is unavailable

- **WHEN** the ERP does not answer the receivables read of a refresh
- **THEN** the response is `503` Problem Details with a generic detail
- **AND** the stored customer, its receivables and its refresh time are unchanged

#### Scenario: The ERP rate limit is exhausted

- **WHEN** the ERP keeps answering `429` until the client gives up
- **THEN** the response is `503` Problem Details and nothing is written

#### Scenario: The ERP returns invalid data

- **WHEN** one receivable returned by the ERP does not match the documented contract
- **THEN** the response is `502` Problem Details with a generic detail
- **AND** neither the customer nor any receivable is written

#### Scenario: The ERP returns another customer's receivable

- **WHEN** the receivables read returns a receivable whose customer code is not the refreshed customer's
- **THEN** the response is `502` Problem Details and nothing is written

### Requirement: Refresh access follows the customer card

The refresh MUST apply the same access as the customer card (RN-08): a `SELLER` refreshes only customers of their own portfolio, `MANAGER` and `FINANCE` refresh any customer, and any other role is refused. A customer outside the seller's portfolio MUST answer exactly like a missing customer, and the ERP MUST NOT be called for a refused, missing or out-of-portfolio customer.

#### Scenario: A seller refreshes a customer of their portfolio

- **WHEN** a seller refreshes a customer linked to them
- **THEN** the response is `200` with the refreshed card

#### Scenario: A seller cannot refresh another portfolio's customer

- **WHEN** a seller refreshes a customer linked to another seller
- **THEN** the response is the same `404` Problem Details as the card of a missing customer
- **AND** the ERP is not called and nothing is written

#### Scenario: A refresh moves the customer out of the seller's portfolio

- **WHEN** a seller refreshes a customer of their portfolio and the ERP now names a seller that matches another seller account
- **THEN** the refreshed data is stored and the customer is linked to the other seller
- **AND** the response is the card's `404` Problem Details, as for any customer outside the caller's portfolio

#### Scenario: Manager and finance refresh any customer

- **WHEN** a manager or a finance user refreshes a customer of any portfolio
- **THEN** the response is `200` with the refreshed card

#### Scenario: Administrator and anonymous callers are refused

- **WHEN** an administrator refreshes a customer
- **THEN** the response is `403` Problem Details and the ERP is not called
- **AND** a request without a session answers `401` Problem Details

### Requirement: Simultaneous refreshes of one customer share one ERP read

While a refresh of a customer is in progress in the API instance, another refresh of the same customer MUST NOT start a second ERP read: it MUST wait for the refresh in progress and answer with the card stored by it, or with the same error status when it failed.

#### Scenario: Two refreshes at the same time

- **WHEN** two authorized users refresh the same customer at the same time
- **THEN** the ERP customer registration is read once
- **AND** both responses are `200` with the same refreshed data

### Requirement: Record when the ERP data of a customer was read

The system MUST store, per customer, the time its ERP data was last read (`erpRefreshedAt`): a successful refresh records the time its ERP read started, and a synchronization records, for every customer it read successfully, the time that synchronization run started (its ERP reads begin right after). The stored time MUST never move back. Data read before the stored time MUST NOT replace the stored data: a refresh whose read started before the stored time answers the stored card without writing, and a synchronization does not write a customer, or that customer's receivables, refreshed after the synchronization run started.

#### Scenario: A refresh records its time

- **WHEN** a refresh succeeds
- **THEN** the stored refresh time of the customer is the time the refresh started reading the ERP

#### Scenario: A synchronization records its time

- **WHEN** a synchronization run reads a customer from the ERP and stores the run's changes
- **THEN** the stored refresh time of that customer is the time the run started, even when the customer's data did not change

#### Scenario: A synchronization does not replace a more recent refresh

- **WHEN** a customer was refreshed after a synchronization run started and the run's data for that customer differs from the stored data
- **THEN** the run keeps the stored customer, receivables and refresh time of that customer

### Requirement: The customer card shows the refresh time

The customer card (`GET /api/v1/customers/{id}` and the refresh response) MUST include `erpRefreshedAt`, the stored refresh time as an ISO 8601 date-time in UTC, or `null` when the customer's ERP data was never read with a recorded time.

#### Scenario: A customer never refreshed

- **WHEN** the card of a customer without a recorded refresh time is read
- **THEN** `erpRefreshedAt` is `null`

#### Scenario: The card shows the last refresh

- **WHEN** a customer was refreshed and its card is read afterwards
- **THEN** `erpRefreshedAt` is the time recorded by that refresh
