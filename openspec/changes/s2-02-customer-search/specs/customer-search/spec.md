## Purpose

Lets sellers, the commercial manager and finance list their customers and find one by name, customer code or CNPJ, seeing only the customers their role and portfolio allow.

## ADDED Requirements

### Requirement: Search access by role

`GET /api/v1/customers` SHALL require a valid session. It SHALL be allowed to the roles `SELLER`, `MANAGER` and `FINANCE`, and SHALL answer `403` Problem Details to any other role, `ADMIN` included. Without a valid session it SHALL answer `401` Problem Details.

#### Scenario: Reject a request without a session

- **WHEN** a customer search is requested without a valid session
- **THEN** the response is `401` with Problem Details and no customer data

#### Scenario: Reject a role that does not search customers

- **WHEN** a user with role `ADMIN` requests a customer search
- **THEN** the response is `403` with Problem Details and no customer data

#### Scenario: Allow seller, manager and finance

- **WHEN** a user with role `SELLER`, `MANAGER` or `FINANCE` requests a customer search with a valid query
- **THEN** the response is `200` with a list of customers

### Requirement: Search is limited to the caller's portfolio

The search SHALL return, for a `SELLER`, only customers whose portfolio seller is that user. It SHALL return, for `MANAGER` and `FINANCE`, customers of every portfolio, including customers without a portfolio seller. The scope SHALL come from the session only; no query parameter SHALL widen or change it. The result limit SHALL apply after the scope, so customers of other portfolios never take places in a seller's results.

#### Scenario: Seller sees only their own portfolio

- **WHEN** two customers named "Construtora Maracatu Ltda" and "Construtora Maracatu Norte Ltda" belong to seller A and seller B, and seller A searches for "maracatu"
- **THEN** only the customer of seller A is returned

#### Scenario: Seller does not see customers without a seller

- **WHEN** a customer that matches the query has no portfolio seller, and a seller searches for it
- **THEN** that customer is not returned

#### Scenario: Manager and finance see every portfolio

- **WHEN** matching customers belong to seller A, seller B and to no seller, and a manager or a finance user searches
- **THEN** all three customers are returned

#### Scenario: Other portfolios do not use up the seller's results

- **WHEN** more customers than the result limit match the query in seller B's portfolio, one matching customer belongs to seller A, and seller A searches
- **THEN** seller A receives exactly their one matching customer

#### Scenario: A request parameter cannot change the scope

- **WHEN** a seller adds an unknown query parameter such as `sellerId` naming another seller
- **THEN** the response is `400` with Problem Details and no customer data

### Requirement: Search criteria

The search text `q` SHALL be trimmed before use. A customer SHALL match when any of these holds:

- its name contains the text, ignoring case;
- its customer code equals the text, ignoring case;
- the text has at least 4 digits, and the customer's CNPJ digits contain the digits of the text, every character that is not a digit being ignored on both sides.

The characters `%`, `_` and `\` SHALL be plain text in the name and code criteria: each matches only itself. A text with fewer than 4 digits SHALL NOT be compared with CNPJs. An empty trimmed text, `q` missing included, SHALL match every customer of the caller's scope. A trimmed text of exactly 1 character SHALL return `200` with an empty list. A text longer than 100 characters SHALL be rejected with `400` Problem Details. A text containing a NUL character (`%00`) SHALL be rejected with `400` Problem Details.

#### Scenario: Match a part of the name in any case

- **WHEN** a manager searches for "MARACATU" and a customer is named "Construtora Maracatu Ltda"
- **THEN** that customer is returned

#### Scenario: Match the customer code exactly in any case

- **WHEN** a manager searches for "c0091" and customers with codes "C0091" and "C00912" exist, and neither name contains "c0091"
- **THEN** only the customer with code "C0091" is returned

#### Scenario: Match a CNPJ typed with punctuation

- **WHEN** a manager searches for "61.636.375/0001-37" and a customer's CNPJ is "61636375000137"
- **THEN** that customer is returned

#### Scenario: Match part of a CNPJ

- **WHEN** a manager searches for "6375" and a customer's CNPJ is "61636375000137"
- **THEN** that customer is returned

#### Scenario: Fewer than 4 digits do not search CNPJs

- **WHEN** a manager searches for "637" and the only customer whose data contains "637" has it in its CNPJ
- **THEN** the list is empty

#### Scenario: A percent query does not list every customer

- **WHEN** a manager searches for "%%" and no customer name contains "%%" and no customer code equals it
- **THEN** the list is empty

#### Scenario: A percent sign does not widen the code match

- **WHEN** a manager searches for "C%" and a customer has code "C0091" and a name that does not contain "c%"
- **THEN** that customer is not returned

#### Scenario: An underscore is found only by itself

- **WHEN** a manager searches for "a_c" and customers are named "Beta_Cia" and "BetaXCia"
- **THEN** only "Beta_Cia" is returned

#### Scenario: A backslash is found by itself

- **WHEN** a manager searches for "a\s" and a customer is named "Delta\Sul"
- **THEN** that customer is returned

#### Scenario: An empty query lists the scope

- **WHEN** a manager searches with `q` missing, empty or made of spaces
- **THEN** the response is `200` with the customers of every portfolio, ordered by name

#### Scenario: An empty query keeps a seller inside their portfolio

- **WHEN** a seller searches with an empty `q`
- **THEN** only the customers of their own portfolio are returned

#### Scenario: A one-character query returns nothing

- **WHEN** a manager searches with one character after trimming
- **THEN** the response is `200` with an empty list

#### Scenario: A query that is too long is rejected

- **WHEN** a manager searches with a `q` longer than 100 characters after trimming
- **THEN** the response is `400` with Problem Details

#### Scenario: A query with a NUL character is rejected

- **WHEN** a seller or a manager searches with `q` set to `ab%00cd` or `%00%00`
- **THEN** the response is `400` with Problem Details

### Requirement: Search result content, order and limit

Each result SHALL carry the customer ID, customer code, name, CNPJ (14 digits), city, state, segment, status and the portfolio seller (ID and name) or `null` when there is none. Results SHALL be ordered by name, then by customer code. A search SHALL contain at most 20 customers, and the list of an empty query at most 100. A customer SHALL appear at most once even when it matches more than one criterion.

#### Scenario: Results are ordered and limited

- **WHEN** 25 customers of the manager's scope match the query
- **THEN** 20 customers are returned, ordered by name and then by customer code

#### Scenario: The list is limited to 100

- **WHEN** 101 customers are in the manager's scope and the query is empty
- **THEN** the first 100 by name and customer code are returned

#### Scenario: A customer matching several criteria appears once

- **WHEN** a customer's name and CNPJ both match the query
- **THEN** that customer appears once in the list

#### Scenario: Result fields

- **WHEN** a manager finds a customer without a portfolio seller
- **THEN** the result carries its ID, code, name, CNPJ, city, state, segment and status, and `seller` is `null`

### Requirement: Search response time

The search SHALL answer in under 2 seconds for a database holding at least 5,000 customers.

#### Scenario: Search a large customer base

- **WHEN** the database holds 5,000 customers with receivables and a manager lists them with an empty query, and searches by a part of a name, by a code and by part of a CNPJ
- **THEN** each response arrives in under 2 seconds
