## Purpose

Lets the sales manager register a supply contract explicitly, usually after checking and correcting a proposal from the triage, so that it enters the contract list with its notice deadline and status. This is the only way a contract read from a document gets stored.

## ADDED Requirements

### Requirement: Manager registers a contract

The system SHALL expose `POST /api/v1/contracts`, which stores one supply contract from the request body and answers `201` with the stored contract in exactly the shape of a contract list entry: `id`, `number`, `customer` (`code` and `name`), `endDate`, `noticeDays`, `noticeDeadline`, `autoRenew`, `hasAmendment`, `status` (`kind`), and `daysUntilDeadline`, computed by the same rules as the contract list for the current day in `America/Recife`. After a `201` the contract SHALL appear in `GET /api/v1/contracts`. The stored start and end dates SHALL be the calendar days sent, independent of the server time zone. The stored contract SHALL have no document file.

#### Scenario: Manager saves the Ipojuca proposal

- **GIVEN** customer C0093 "Construções Ipojuca S.A." exists, no contract CF-2025-019 is stored, and the clock reads 2026-11-22 in Recife
- **WHEN** a manager posts number "CF-2025-019", that customer's id, start date 2025-12-10, end date 2026-12-09, notice days 15, `autoRenew` false, `hasAmendment` false, payment terms "Boleto em 28 dias", and minimum volume 3500000 cents
- **THEN** the response is `201` with `number` "CF-2025-019", customer `{ code: "C0093", name: "Construções Ipojuca S.A." }`, `endDate` 2026-12-09, `noticeDays` 15, `noticeDeadline` 2026-11-24, `autoRenew` false, `hasAmendment` false, `status.kind` `NOTIFY_BY`, and `daysUntilDeadline` 2

#### Scenario: Saved contract enters the list

- **WHEN** a manager registers a contract and then requests the contract list
- **THEN** the list holds the new contract in its place by notice deadline

#### Scenario: Late evening in Recife keeps the day

- **GIVEN** the process time zone is `UTC` and the clock reads 2026-11-23T01:30:00Z (22:30 on 2026-11-22 in Recife)
- **WHEN** a manager registers a contract with end date 2026-12-09 and 15 notice days
- **THEN** the stored end date read back is 2026-12-09 and `daysUntilDeadline` is 2

#### Scenario: Automatic renewal uses the same deadline rule

- **WHEN** a manager registers a contract with end date 2027-02-28, 60 notice days, and `autoRenew` true
- **THEN** `noticeDeadline` is 2026-12-30

### Requirement: Registration body is validated

The request body SHALL be a JSON object with exactly these fields, and any other field, missing field, or wrong type SHALL be answered `400` Problem Details without storing anything:

- `number`: text, 1 to 40 characters after surrounding spaces are removed;
- `customerId`: the customer's identifier (UUID);
- `startDate` and `endDate`: calendar dates `YYYY-MM-DD` that exist, with `endDate` not earlier than `startDate`;
- `noticeDays`: integer from 0 to 365;
- `autoRenew` and `hasAmendment`: booleans;
- `paymentTerms`: text, 1 to 500 characters after surrounding spaces are removed;
- `minVolumeCents`: integer from 0 to 2147483647.

#### Scenario: Extra field

- **WHEN** a manager posts a valid body with an additional field `file`
- **THEN** the response is `400` and no contract is stored

#### Scenario: End before start

- **WHEN** a manager posts `startDate` 2026-03-01 and `endDate` 2026-02-28
- **THEN** the response is `400` and no contract is stored

#### Scenario: Impossible date

- **WHEN** a manager posts `endDate` 2027-02-30
- **THEN** the response is `400` and no contract is stored

#### Scenario: Blank number

- **WHEN** a manager posts `number` " "
- **THEN** the response is `400` and no contract is stored

#### Scenario: Negative or fractional amount

- **WHEN** a manager posts `minVolumeCents` -1 or 10.5
- **THEN** the response is `400` and no contract is stored

#### Scenario: Body that is not JSON

- **WHEN** a manager posts a body that is not valid JSON
- **THEN** the response is `400` and no contract is stored

### Requirement: Customer must exist

The system SHALL answer `404` Problem Details with `detail` "Customer not found." and store nothing when no customer has the given `customerId`.

#### Scenario: Unknown customer

- **WHEN** a manager posts a valid body whose `customerId` belongs to no customer
- **THEN** the response is `404` and no contract is stored

### Requirement: Contract number is unique

The system SHALL answer `409` Problem Details with `detail` "A contract with this number already exists." and store nothing when a contract with the same number (after surrounding spaces are removed, compared exactly) is already stored, including when two registrations with the same number arrive at the same time.

#### Scenario: Number already registered

- **GIVEN** contract CF-2025-019 is stored
- **WHEN** a manager posts a valid body with number "CF-2025-019"
- **THEN** the response is `409` and the stored contract CF-2025-019 is unchanged

#### Scenario: Number with surrounding spaces

- **GIVEN** contract CF-2025-019 is stored
- **WHEN** a manager posts a valid body with number " CF-2025-019 "
- **THEN** the response is `409`

#### Scenario: Concurrent registrations of the same number

- **WHEN** two managers post valid bodies with the same new number at the same time
- **THEN** exactly one response is `201`, the other is `409`, and one contract with that number is stored

### Requirement: Only sales managers can register a contract

The system SHALL allow only users with the `MANAGER` role to register a contract, with the same access rule as the contract list. A request without a valid session SHALL be answered `401`, and a request from a user with the `SELLER`, `FINANCE`, or `ADMIN` role SHALL be answered `403`, both as Problem Details, before the body is validated and without storing anything.

#### Scenario: No session

- **WHEN** a request without a valid session posts a valid body
- **THEN** the response is `401` and no contract is stored

#### Scenario: Seller

- **WHEN** a signed-in seller posts a valid body
- **THEN** the response is `403` and no contract is stored

#### Scenario: Finance

- **WHEN** a signed-in finance user posts a valid body
- **THEN** the response is `403` and no contract is stored

#### Scenario: Administrator

- **WHEN** a signed-in administrator posts a valid body
- **THEN** the response is `403` and no contract is stored

#### Scenario: Seller with an invalid body

- **WHEN** a signed-in seller posts an invalid body
- **THEN** the response is `403`, not `400`

### Requirement: Registration stays out of logs

The system SHALL NOT write the request body, the contract number, the customer, the dates, the payment terms, or the amount of a registration to logs. Failures SHALL reach the client only as Problem Details without internal messages or stack traces.

#### Scenario: Registration log

- **WHEN** a manager registers a contract or receives `400`, `404`, or `409`
- **THEN** no log entry contains any value from the body

#### Scenario: Database failure

- **WHEN** storing the contract fails for a reason other than a duplicate number
- **THEN** the response is `500` with a generic Problem Details body and no internal detail

### Requirement: Registration contract published in OpenAPI

The published OpenAPI document SHALL describe `POST /api/v1/contracts` with its JSON request body and the responses `201`, `400`, `401`, `403`, `404`, and `409`, generated from the same schemas that validate the request and the response. A response that breaks its schema SHALL be answered `500` with a generic Problem Details body.

#### Scenario: Contract lists the operation

- **WHEN** the OpenAPI document is generated
- **THEN** it holds `POST /api/v1/contracts` with the request body fields of the registration and the responses `201`, `400`, `401`, `403`, `404`, and `409`

#### Scenario: Committed document is current

- **WHEN** `pnpm openapi:check` runs
- **THEN** it passes
