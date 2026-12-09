## Purpose

Lets a user download the customer list and the "My orders" list as a CSV file that holds what the screen shows for the same search and filters, limited to the user's scope.

## ADDED Requirements

### Requirement: Export access follows the exported screen

The customer export MUST admit exactly the roles that may search customers, and the order export exactly the roles that may list "My orders". A request without a valid session MUST receive `401` and a request of another role MUST receive `403`, both as Problem Details.

#### Scenario: Customer export without a session

- **WHEN** a request without a session asks for the customer export
- **THEN** the system answers `401` with a Problem Details body and no CSV

#### Scenario: Customer export by an administrator

- **WHEN** an `ADMIN` asks for the customer export
- **THEN** the system answers `403` with a Problem Details body and no CSV

#### Scenario: Customer export by seller, manager and finance

- **WHEN** a `SELLER`, a `MANAGER` or a `FINANCE` user asks for the customer export
- **THEN** the system answers `200` with a CSV file

#### Scenario: Order export without a session

- **WHEN** a request without a session asks for the order export
- **THEN** the system answers `401` with a Problem Details body and no CSV

#### Scenario: Order export by finance and administrator

- **WHEN** a `FINANCE` or an `ADMIN` user asks for the order export
- **THEN** the system answers `403` with a Problem Details body and no CSV

#### Scenario: Order export by seller and manager

- **WHEN** a `SELLER` or a `MANAGER` asks for the order export
- **THEN** the system answers `200` with a CSV file

### Requirement: Customer export holds the customer search result

The customer export MUST hold the customers the customer search returns for the same `q` and the same user, in the same order (name, then customer code), without pagination. A seller MUST receive only the customers of their own portfolio; a manager and a finance user MUST receive every customer, customers without a seller included. The query MUST accept only `q`, validated as in the customer search; any other parameter MUST answer `400`.

#### Scenario: Seller exports only their portfolio

- **WHEN** a seller exports customers with an empty `q`, and customers exist in their portfolio, in another seller's portfolio and without a seller
- **THEN** the file holds only the customers of their portfolio, sorted by name

#### Scenario: Manager and finance export every customer

- **WHEN** a manager or a finance user exports customers with an empty `q`
- **THEN** the file holds every customer, customers without a seller included

#### Scenario: Search text narrows the export

- **WHEN** a user exports customers with `q=maracatu`
- **THEN** the file holds only the customers whose name contains the text or whose customer code or CNPJ digits start with it, as the customer search does

#### Scenario: Unknown query parameter

- **WHEN** a user exports customers with a parameter other than `q`, such as `sellerId`
- **THEN** the system answers `400` with a Problem Details body

### Requirement: Order export holds the "My orders" result

The order export MUST hold the orders "My orders" lists for the same user and the same `customerId` and `status` filters, newest first, without pagination. The query MUST accept only `customerId` and `status`, validated as in "My orders"; any other parameter, `cursor` included, MUST answer `400`.

#### Scenario: Seller exports only their own orders

- **WHEN** a seller exports orders, and orders exist that they created and that another seller created
- **THEN** the file holds only the orders "My orders" lists for them, newest first

#### Scenario: Customer filter

- **WHEN** a user exports orders with `customerId` set to one of their customers
- **THEN** the file holds only their orders of that customer

#### Scenario: Status filter

- **WHEN** a user exports orders with `status=SENT_TO_ERP`
- **THEN** the file holds only their orders in that status

#### Scenario: Cursor is not accepted

- **WHEN** a user exports orders with a `cursor` parameter
- **THEN** the system answers `400` with a Problem Details body

### Requirement: Export row limit

Each export MUST hold at most 5,000 data rows, taken after the user's scope and filters, in the order of the screen. When more rows match, the file MUST hold the first 5,000 and its name MUST end with `-incompleto` before the extension. The CSV MUST NOT carry a warning row.

#### Scenario: Export over the limit

- **WHEN** a user's export matches 5,001 rows
- **THEN** the file holds the header and the first 5,000 rows, and its name ends with `-incompleto.csv`

#### Scenario: Export at the limit

- **WHEN** a user's export matches exactly 5,000 rows
- **THEN** the file holds the header and the 5,000 rows, and its name has no `-incompleto` suffix

#### Scenario: Limit after the seller's scope

- **WHEN** a seller exports customers while more than 5,000 customers exist in other portfolios and few in theirs
- **THEN** the file holds every customer of their portfolio and its name has no `-incompleto` suffix

### Requirement: CSV file format

Each export MUST answer `Content-Type: text/csv; charset=utf-8`, `Cache-Control: no-store` and `Content-Disposition: attachment` with the file name `clientes-AAAA-MM-DD.csv` or `pedidos-AAAA-MM-DD.csv`, where the date is the current day in America/Recife. The body MUST start with a UTF-8 byte order mark, followed by a header row and one row per record, each row ended by CRLF. Fields MUST be separated by `;`. A field that holds `;`, `"` or a line break MUST be enclosed in double quotes, with each `"` doubled.

#### Scenario: Customer file header and name

- **WHEN** a user exports customers on 2026-12-09 in America/Recife
- **THEN** the body starts with the byte order mark and the row `Código;Nome;CNPJ;Situação;Vendedor`, and the file is named `clientes-2026-12-09.csv`

#### Scenario: Order file header and name

- **WHEN** a user exports orders on 2026-12-09 in America/Recife
- **THEN** the body starts with the byte order mark and the row `Número no ERP;Código do cliente;Nome do cliente;Data de criação;Situação;Total`, and the file is named `pedidos-2026-12-09.csv`

#### Scenario: Date of the file name in Recife

- **WHEN** a user exports at 2026-12-10T01:30:00Z, which is still 2026-12-09 in America/Recife
- **THEN** the file name carries `2026-12-09`

#### Scenario: Field with a separator or quotes

- **WHEN** a customer is named `Silva; Souza "Filial"`
- **THEN** its name field is written as `"Silva; Souza ""Filial"""`

#### Scenario: Empty result

- **WHEN** nothing matches the export
- **THEN** the file holds the byte order mark and the header row only

### Requirement: Exported values as the screen shows them

A customer row MUST hold the customer code, the name, the CNPJ as `00.000.000/0000-00`, the status label and the name of the portfolio seller, empty when the customer has no seller. An order row MUST hold the ERP order number, empty while the order has none, the customer code and name, the creation date as `dd/mm/aaaa` in America/Recife, the status label and the total the screen shows (the ERP total once the ERP accepted the order, the reviewed total before) in reais as `12.500,00`, converted from cents. Status labels MUST be the Portuguese labels of the screens: customer `ACTIVE` "Ativo", `BLOCKED` "Bloqueado", `INACTIVE` "Inativo", `PROSPECT` "Prospecto"; order `DRAFT` "Rascunho", `SENDING` "Enviando", `SENT_TO_ERP` "Enviado ao ERP", `SEND_ERROR` "Erro de envio", `CREDIT_BLOCKED` "Crédito bloqueado", `AWAITING_FINANCE` "Aguardando financeiro", `APPROVED` "Aprovado", `REJECTED` "Recusado". The internal status code MUST NOT appear.

#### Scenario: Customer row

- **WHEN** an active customer with code `C0001`, name `Construtora Maracatu Ltda`, CNPJ `12345678000190` and seller `Ana Souza` is exported
- **THEN** its row is `C0001;Construtora Maracatu Ltda;12.345.678/0001-90;Ativo;Ana Souza`

#### Scenario: Customer without a seller

- **WHEN** a customer without a seller is exported by a manager
- **THEN** its seller field is empty

#### Scenario: Order row with amount over a thousand reais

- **WHEN** an order with ERP number `40123`, created at 2026-12-04T15:00:00Z, in `SENT_TO_ERP`, with ERP total `1250000` cents is exported
- **THEN** its row holds `40123`, the customer code and name, `04/12/2026`, `Enviado ao ERP` and `12.500,00`

#### Scenario: Amount with cents

- **WHEN** an order total is `1050` cents
- **THEN** its total field is `10,50`

#### Scenario: Order without an ERP number

- **WHEN** a draft order is exported
- **THEN** its ERP number field is empty and its status field is `Rascunho`

#### Scenario: Creation date in Recife

- **WHEN** an order was created at 2026-12-05T02:00:00Z, which is 2026-12-04 in America/Recife
- **THEN** its creation date field is `04/12/2026`

### Requirement: Formula injection guard

Every text cell MUST be written with a leading `'` when its value starts with `=`, `+`, `-` or `@`, when such a character follows only spaces or control characters at the start of the value, or when the value starts with a tab or a carriage return. Dates and amounts the export formats itself MUST NOT receive the `'`.

#### Scenario: Customer name starting with an equals sign

- **WHEN** a customer is named `=HYPERLINK("http://example.test")`
- **THEN** its name field is written as `"'=HYPERLINK(""http://example.test"")"`

#### Scenario: Each dangerous first character

- **WHEN** a customer name starts with `+`, `-` or `@`
- **THEN** its name field starts with `'`

#### Scenario: Dangerous character after leading spaces

- **WHEN** a customer is named `  =1+1`
- **THEN** its name field is written as `'  =1+1`

#### Scenario: Ordinary text

- **WHEN** a customer is named `Construtora Maracatu Ltda`
- **THEN** its name field is written unchanged

### Requirement: Export failures reveal nothing

An export that fails MUST answer a Problem Details body without internal detail or stack trace, and MUST NOT answer a partial CSV. The export MUST NOT write the CSV content or the exported records to the log.

#### Scenario: Invalid query value

- **WHEN** a user exports orders with `status=UNKNOWN`
- **THEN** the system answers `400` with a Problem Details body and no CSV
