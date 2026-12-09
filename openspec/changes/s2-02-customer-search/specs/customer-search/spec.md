## Purpose

Lets sellers, the commercial manager and finance list their customers and find one by part of the name, the start of the customer code or the start of the CNPJ, seeing only the customers their role and portfolio allow.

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

#### Scenario: A code or CNPJ prefix stays inside the seller's portfolio

- **WHEN** a seller searches for the start of a customer code or of a CNPJ, and matching customers belong to that seller, to another seller and to no seller
- **THEN** only the customer of that seller is returned, while a manager receives all of them

#### Scenario: A request parameter cannot change the scope

- **WHEN** a seller adds an unknown query parameter such as `sellerId` naming another seller
- **THEN** the response is `400` with Problem Details and no customer data

### Requirement: Search criteria

The search text `q` SHALL be trimmed before use. A customer SHALL match when any of these holds:

- its name contains the text, ignoring case;
- its customer code starts with the text, ignoring case;
- the text is a CNPJ text, and the customer's CNPJ digits start with the digits of the text.

A CNPJ text SHALL be a text made only of digits and the characters `.`, `/`, `-` and space, with at least 1 digit. Its digits SHALL be the digits of the text, every other character being dropped. A text with any other character, such as a letter, a comma or an underscore, SHALL NOT be a CNPJ text: it SHALL NOT be compared with CNPJs, and its digits SHALL NOT be extracted. The minimum of digits SHALL be the same value as the minimum length of the text, which is 1 character. A text may match by more than one criterion; the customers returned SHALL be the union of the matches of every criterion that applies.

The characters `%`, `_` and `\` SHALL be plain text in the name and code criteria: each matches only itself. An empty trimmed text, `q` missing included, SHALL match every customer of the caller's scope. A trimmed text of exactly 1 character SHALL be searched like any other text; only an empty trimmed text lists the scope. A text longer than 100 characters SHALL be rejected with `400` Problem Details. A text containing a NUL character (`%00`) SHALL be rejected with `400` Problem Details.

#### Scenario: Match a part of the name in any case

- **WHEN** a manager searches for "MARACATU" and a customer is named "Construtora Maracatu Ltda"
- **THEN** that customer is returned

#### Scenario: Match the start of the customer code in any case

- **WHEN** a manager searches for "C00" or "c00" and customers with codes "C009", "C0091", "XC009" and "C010" exist, and no name contains the text
- **THEN** only the customers with codes "C009" and "C0091" are returned

#### Scenario: A complete customer code still matches

- **WHEN** a manager searches for "C0091" or "c0091" and customers with codes "C0091" and "C0092" exist
- **THEN** only the customer with code "C0091" is returned

#### Scenario: The middle or the end of a customer code does not match

- **WHEN** a manager searches for "009" or "91" and a customer has code "C0091" and a name and CNPJ that do not match
- **THEN** the list is empty

#### Scenario: Match the start of a CNPJ

- **WHEN** a manager searches for "55", "557", "55.7" or "55.79" and a customer's CNPJ is "55794120000100"
- **THEN** that customer is returned, and a customer whose CNPJ is "66794120000100" is not

#### Scenario: Punctuation is ignored in the CNPJ

- **WHEN** a manager searches for "55.794.120/0001-00" or for "55 79" and a customer's CNPJ is "55794120000100"
- **THEN** that customer is returned, exactly as for "55794120000100" and "5579"

#### Scenario: The middle or the end of a CNPJ does not match

- **WHEN** a manager searches for "794", "7941", "00100" or "120/0001" and a customer's CNPJ is "55794120000100", and no name or code matches
- **THEN** the list is empty

#### Scenario: A text without digits does not search CNPJs

- **WHEN** a manager searches for ".", "/" or "-" and a customer has CNPJ "55794120000100" and no name or code holding that character
- **THEN** the list is empty

#### Scenario: A single digit searches the start of CNPJs

- **WHEN** a manager searches for "5" or for "5." and a customer's CNPJ is "55794120000100", and a customer's CNPJ is "66794120000100"
- **THEN** only the customer whose CNPJ starts with 5 is returned

#### Scenario: A text with letters is not turned into digits

- **WHEN** a manager searches for "C009", "c009", "Loja 55" or "55a", and a customer's CNPJ starts with "009" or with "55", and no name or code matches
- **THEN** the list is empty

#### Scenario: A comma or an underscore takes the text out of the CNPJ rule

- **WHEN** a manager searches for "55,7" or "55_7" and a customer's CNPJ is "55794120000100"
- **THEN** the text is not compared with CNPJs and that customer is not returned

#### Scenario: A text of digits matches by name, code and CNPJ

- **WHEN** a manager searches for "55", one customer is named "Loja 55", another has code "55X", a third has CNPJ "55794120000100", and a fourth matches none of them
- **THEN** the first three are returned, ordered by name, and the fourth is not

#### Scenario: A percent query does not list every customer

- **WHEN** a manager searches for "%%" and no customer name contains "%%" and no customer code starts with it
- **THEN** the list is empty

#### Scenario: A percent sign does not widen the code match

- **WHEN** a manager searches for "C%" and a customer has code "C0091" and a name that does not contain "c%"
- **THEN** that customer is not returned

#### Scenario: A percent sign does not widen the CNPJ match

- **WHEN** a manager searches for "5%" or "%7" and a customer's CNPJ is "55794120000100", and no name or code matches
- **THEN** the list is empty

#### Scenario: An underscore is found only by itself

- **WHEN** a manager searches for "a_c" and customers are named "Beta_Cia" and "BetaXCia"
- **THEN** only "Beta_Cia" is returned

#### Scenario: An underscore in the start of a customer code is found only by itself

- **WHEN** a manager searches for "c_1" and customers have codes "C_10" and "CX10"
- **THEN** only the customer with code "C_10" is returned

#### Scenario: A backslash is found by itself

- **WHEN** a manager searches for "a\s" and a customer is named "Delta\Sul"
- **THEN** that customer is returned

#### Scenario: An empty query lists the scope

- **WHEN** a manager searches with `q` missing, empty or made of spaces
- **THEN** the response is `200` with the customers of every portfolio, ordered by name

#### Scenario: An empty query keeps a seller inside their portfolio

- **WHEN** a seller searches with an empty `q`
- **THEN** only the customers of their own portfolio are returned

#### Scenario: A one-letter query matches the name and the start of the code

- **WHEN** a manager searches for "a" or "A", a customer is named "Maracatu", another has code "A100" and a name without "a", and a third has a name and a code without "a"
- **THEN** the first two are returned and the third is not

#### Scenario: A one-digit query matches by name, code and CNPJ

- **WHEN** a manager searches for "5", one customer is named "Loja 5", another has code "5X", a third has CNPJ "55794120000100", and a fourth matches none of them
- **THEN** the first three are returned, ordered by name, and the fourth is not

#### Scenario: A text that is empty after trimming lists the scope

- **WHEN** a manager searches with a single space, or with spaces only
- **THEN** the response is `200` with the customers of the scope, as for an empty query

#### Scenario: A single pattern character is plain text

- **WHEN** a manager searches for "%", "_" or "\", a customer is named "100% Ferro", another has code "_X1", a third has a name with a backslash, and other customers have none of them
- **THEN** only the customers that hold that character in the name, or at the start of the code, are returned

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

#### Scenario: A code or CNPJ prefix is limited to 20

- **WHEN** 21 customers of the manager's scope have codes that start with the query, or CNPJs that start with its digits
- **THEN** 20 customers are returned, ordered by name and then by customer code

#### Scenario: The list is limited to 100

- **WHEN** 101 customers are in the manager's scope and the query is empty
- **THEN** the first 100 by name and customer code are returned

#### Scenario: A customer matching several criteria appears once

- **WHEN** a customer's name, code and CNPJ all match the query
- **THEN** that customer appears once in the list

#### Scenario: Result fields

- **WHEN** a manager finds a customer without a portfolio seller
- **THEN** the result carries its ID, code, name, CNPJ, city, state, segment and status, and `seller` is `null`

### Requirement: Search response time

The search SHALL answer in under 2 seconds for a database holding at least 5,000 customers.

#### Scenario: Search a large customer base

- **WHEN** the database holds 5,000 customers with receivables and a manager lists them with an empty query, and searches by a part of a name, by a complete code and by a complete CNPJ
- **THEN** each response arrives in under 2 seconds
