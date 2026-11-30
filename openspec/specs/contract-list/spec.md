# contract-list Specification

## Purpose

Lets the commercial manager see every supply contract with its notice deadline and status, ordered by urgency, so that renewal notices are sent in time.

## Requirements

### Requirement: Contract list content

The system SHALL expose `GET /api/v1/contracts`, which answers 200 with one entry per contract. Each entry MUST carry the customer name and code, the contract number, the end date of the term, the notice period in days, `autoRenew`, `hasAmendment`, the notice deadline, the status kind and the days until the deadline. Dates MUST be calendar dates in the form `YYYY-MM-DD`. The notice deadline MUST be the end date minus the notice days in calendar days (RN-11) and MUST be present on every entry, including expired ones. The status kind MUST be one of `EXPIRED`, `NOTICE_OVERDUE`, `NOTIFY_BY` or `ON_TRACK`, as defined by `contract-status`. The days until the deadline MUST be the number of calendar days from the reference day to the notice deadline, negative when the deadline has passed. The response MUST NOT carry display text, payment terms, minimum volume or the document path.

#### Scenario: Entry for a contract in the notice window

- **GIVEN** contract CF-2025-019 of customer C0093 "Construções Ipojuca S.A.", ending on 2026-12-09 with 15 notice days, no renewal and no amendment
- **WHEN** a manager requests the list on 2026-11-22
- **THEN** the response is 200 and the entry for CF-2025-019 has customer `{ code: "C0093", name: "Construções Ipojuca S.A." }`, `endDate` 2026-12-09, `noticeDays` 15, `autoRenew` false, `hasAmendment` false, `noticeDeadline` 2026-11-24, `status.kind` `NOTIFY_BY` and `daysUntilDeadline` 2

#### Scenario: Expired contract still shows its deadline

- **GIVEN** contract CF-2025-011 of customer C0091, ending on 2026-10-31 with 30 notice days
- **WHEN** a manager requests the list on 2026-11-22
- **THEN** its entry has `noticeDeadline` 2026-10-01, `status.kind` `EXPIRED` and `daysUntilDeadline` -52

#### Scenario: Amendment and automatic renewal flags

- **GIVEN** contract CF-2025-016 with an amendment, whose resolved end date is 2027-05-15, and contract CF-2026-005 with automatic renewal
- **WHEN** a manager requests the list
- **THEN** CF-2025-016 has `hasAmendment` true and `endDate` 2027-05-15, and CF-2026-005 has `autoRenew` true

#### Scenario: No contracts

- **GIVEN** no contracts exist
- **WHEN** a manager requests the list
- **THEN** the response is 200 with an empty list

### Requirement: Contract list ordering

The system SHALL return the list ordered by notice deadline ascending, regardless of status. Contracts with the same notice deadline MUST be ordered by contract number ascending.

#### Scenario: Six client contracts on the reference day

- **GIVEN** the six client contracts
- **WHEN** a manager requests the list on 2026-11-22
- **THEN** the numbers appear in this order: CF-2025-011, CF-2025-014, CF-2025-019, CF-2026-002, CF-2026-005, CF-2025-016

#### Scenario: Same deadline

- **GIVEN** two contracts whose notice deadline is the same day
- **WHEN** a manager requests the list
- **THEN** the contract with the lower number comes first

### Requirement: Reference day

The system SHALL evaluate the status and the days until the deadline for the current calendar day in the `America/Recife` time zone, read from an injected clock. The time of day and the server time zone MUST NOT change the result.

#### Scenario: Statuses on the reference day of the client answer key

- **GIVEN** the six client contracts and a clock reading 2026-11-22
- **WHEN** a manager requests the list
- **THEN** the status kinds are `EXPIRED` for CF-2025-011, `NOTICE_OVERDUE` for CF-2025-014, `NOTIFY_BY` for CF-2025-019 and CF-2026-002, and `ON_TRACK` for CF-2026-005 and CF-2025-016

#### Scenario: Late evening in Recife is still the same day

- **GIVEN** a clock reading 2026-11-23 01:30 UTC, which is 2026-11-22 22:30 in Recife
- **WHEN** a manager requests the list
- **THEN** the days until the deadline are counted from 2026-11-22

#### Scenario: Status changes with the day

- **GIVEN** contract CF-2025-019 and a clock reading 2026-11-25
- **WHEN** a manager requests the list
- **THEN** its status kind is `NOTICE_OVERDUE` and `daysUntilDeadline` is -1

### Requirement: Client contract seed

The system SHALL provide an idempotent seed with the six client contracts: CF-2025-011 (C0091), CF-2025-014 (C0032), CF-2025-019 (C0093), CF-2026-002 (C0010), CF-2026-005 (C0107) and CF-2025-016 (C0014), with the terms read from the signed documents. Each contract MUST have its customer, identified by the ERP code, created when missing. Running the seed again MUST NOT duplicate contracts or customers and MUST NOT overwrite customer data already synchronized from the ERP. The minimum monthly volume MUST be stored in whole cents. For CF-2025-016 the seed MUST hold the terms after the first amendment: end date 2027-05-15 and minimum volume R$ 55.000,00.

#### Scenario: Seed on an empty database

- **GIVEN** a database without contracts
- **WHEN** the seed runs
- **THEN** exactly six contracts exist, each linked to the customer with the code listed above, with `minVolumeCents` 7000000 for CF-2025-011 and 5500000 for CF-2025-016

#### Scenario: Seed runs twice

- **GIVEN** a database where the seed already ran
- **WHEN** the seed runs again
- **THEN** there are still six contracts and one customer per code

#### Scenario: Customer already synchronized

- **GIVEN** customer C0091 already exists with data from the ERP
- **WHEN** the seed runs
- **THEN** the customer keeps its ERP data and the contract CF-2025-011 is linked to it

### Requirement: Manager-only access

The system SHALL allow only users with the `MANAGER` role to read the contract list. A request without a valid session MUST be answered 401, and a request from a user with the `SELLER`, `FINANCE` or `ADMIN` role MUST be answered 403, both as Problem Details without contract data. This requirement depends on the authentication and authorization delivered by F01.

#### Scenario: Manager reads the list

- **GIVEN** a signed-in user with the `MANAGER` role
- **WHEN** the user requests the list
- **THEN** the response is 200 with the contracts

#### Scenario: No session

- **GIVEN** a request without a valid session
- **WHEN** the list is requested
- **THEN** the response is 401 and carries no contract data

#### Scenario: Role without access

- **GIVEN** a signed-in user with the `SELLER` role
- **WHEN** the user requests the list
- **THEN** the response is 403 and carries no contract data

#### Scenario: Finance without access

- **GIVEN** a signed-in user with the `FINANCE` role
- **WHEN** the user requests the list
- **THEN** the response is 403 and carries no contract data

#### Scenario: Administrator without access

- **GIVEN** a signed-in user with the `ADMIN` role
- **WHEN** the user requests the list
- **THEN** the response is 403 and carries no contract data

### Requirement: Response contract

The system SHALL validate the list response with the same schema that generates its OpenAPI description, and the published `openapi.json` MUST describe `GET /api/v1/contracts` with its 200, 401 and 403 answers. A response that violates its schema MUST be answered 500 with a generic Problem Details body.

#### Scenario: OpenAPI describes the list

- **WHEN** the OpenAPI document is generated
- **THEN** it contains `GET /api/v1/contracts` whose 200 response schema lists the fields of the contract list entry

#### Scenario: Response breaks its own contract

- **GIVEN** stored data that cannot be serialized by the response schema
- **WHEN** a manager requests the list
- **THEN** the response is 500 with a generic Problem Details body and no internal detail
