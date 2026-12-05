## MODIFIED Requirements

### Requirement: Single ERP dispatch and recovery of order outcome

The portal SHALL prevent duplicate ERP orders for a portal order, including across concurrent requests and restarts. A dispatch SHALL use the immutable portal order ID as both `Idempotency-Key` and `referenciaPortal`. A verified acceptance SHALL persist `SENT_TO_ERP`, the ERP number and the ERP total as the authoritative amount. The reviewed snapshot SHALL remain available for comparison. A sending state SHALL become recoverable after 60 seconds.

A dispatch SHALL make up to 3 attempts in total with the same body and the same `Idempotency-Key`. It SHALL retry on a 429 or 503 answer, a network error or a timeout, waiting the shorter of the ERP's `Retry-After` (or a short backoff when absent) and 500 ms. It SHALL start an attempt only while the remaining submission budget allows a POST, SHALL NOT follow redirects, and SHALL NOT log bodies or keys.

The final POST outcome SHALL be classified as follows:

- A `201` with a valid body for this portal order is an acceptance.
- A `422` is a definitive refusal.
- A `400` or `401`, or a `429` or `503` on the last attempt when no attempt failed ambiguously, means the order was not created.
- A network error or timeout on any attempt without a later definitive answer, a `409`, a success with an invalid or non-matching body, or any other status is uncertain.

An uncertain outcome SHALL leave the order in `SEND_ERROR` with `order-send-uncertain` and the dispatch marker kept. A not-created outcome SHALL leave the order in `SEND_ERROR` with `order-send-unavailable`, clear the dispatch marker and offer `retry-send`.

When an earlier POST may have reached the ERP (the dispatch marker is present, in `SEND_ERROR` or in a `SENDING` state whose lease expired), a retry SHALL consult the paginated team listing before any POST. A verified matching order resolves to `SENT_TO_ERP`, independent of listing order and immediate visibility. A complete listing that does not contain the order SHALL clear the marker and continue as a new send in the same request: the reviewed items, current prices and credit are checked again, and the POST uses the same key. If the remaining budget does not allow a POST, the order SHALL end in `SEND_ERROR` with `order-send-unavailable` and `retry-send`. A listing that is unavailable, incomplete, ambiguous or conflicting SHALL keep the attempt uncertain without any POST.

#### Scenario: Submit a confirmed draft at the credit limit

- **WHEN** a seller or manager submits valid reviewed items at the exact current credit limit and the ERP accepts
- **THEN** the ERP receives the expected customer, items and quantities, both the idempotency key and portal reference equal the portal order ID, and the API reports `SENT_TO_ERP`, the ERP number and the final ERP total

#### Scenario: Concurrent and repeated sends

- **WHEN** two submissions overlap or the same order is submitted again after acceptance
- **THEN** the ERP receives one accepted order, and the API reports progress or the same final ERP number

#### Scenario: Recover a pre-dispatch failure

- **WHEN** an authorized actor retries after a confirmed pre-dispatch failure, including a restart before the system could dispatch
- **THEN** the system verifies the reviewed items, current prices and credit before attempting the ERP POST

#### Scenario: Retry a transient ERP failure without duplicating

- **WHEN** the first POST receives a 503 and the second receives a 201
- **THEN** both POSTs carry the same body and the same `Idempotency-Key`, the API reports `SENT_TO_ERP` with the ERP number, and the ERP holds one order

#### Scenario: Retry after a network error

- **WHEN** a POST fails with a network error or timeout and the next attempt receives a 201
- **THEN** the second POST reuses the same key and body and the order is accepted once

#### Scenario: Bound the retry wait by the ERP hint and the cap

- **WHEN** the ERP answers 429 with a `Retry-After` larger than 500 ms
- **THEN** the portal waits at most 500 ms before the next attempt, and when the header is absent it waits a short backoff within the same cap

#### Scenario: Stop retrying when the budget runs out

- **WHEN** the remaining submission budget cannot cover another POST, or 3 attempts have been made
- **THEN** no further POST starts, and the outcome is classified from the attempts already made

#### Scenario: Send nothing when the budget is already spent

- **WHEN** the submission budget is exhausted before any POST attempt starts
- **THEN** no request leaves, the order is in `SEND_ERROR` with `order-send-unavailable`, the dispatch marker is cleared and the next action is `retry-send`

#### Scenario: Never follow a redirect

- **WHEN** the ERP answers a POST with a redirect
- **THEN** the portal does not request the target, and the attempt is uncertain

#### Scenario: Persistent unavailability before any ambiguous failure

- **WHEN** all attempts receive 503 or 429 answers and none failed with a network error or timeout
- **THEN** the order is in `SEND_ERROR` with `order-send-unavailable`, the dispatch marker is cleared and the next action is `retry-send`

#### Scenario: Persistent failure after an ambiguous attempt

- **WHEN** any attempt fails with a network error or timeout and no later attempt receives a definitive answer
- **THEN** the order is in `SEND_ERROR` with `order-send-uncertain`, the marker is kept and the next action is `reconcile`

#### Scenario: Treat an invalid key or credential as not created

- **WHEN** the ERP answers 400 for a missing key or 401 for an invalid API key
- **THEN** the order is in `SEND_ERROR` with `order-send-unavailable`, the marker is cleared and the next action is `retry-send`

#### Scenario: Treat a key conflict as uncertain

- **WHEN** the ERP answers 409 because the key was used with other content
- **THEN** the order is in `SEND_ERROR` with `order-send-uncertain`, the marker is kept and the next action is `reconcile`

#### Scenario: Treat an undocumented refusal as uncertain

- **WHEN** the ERP returns a status that is not documented for the POST, a redirect, or a success whose body is invalid or does not match this order (a `422` is a definitive refusal and is excluded)
- **THEN** the order is in `SEND_ERROR` with `order-send-uncertain` and the next action is `reconcile`

#### Scenario: Recover an acceptance whose response was lost

- **WHEN** the ERP accepted the order, the portal lost the response, and recovery finds a matching ERP order
- **THEN** the portal finds the matching reference across pages without assuming a sort order, records the matching ERP number and `SENT_TO_ERP`, and issues no further POST

#### Scenario: Leave an unresolved attempt safe to consult again

- **WHEN** a potentially dispatched order cannot be verified because listing is unavailable, incomplete, ambiguous or has conflicting matches
- **THEN** the order remains in `SEND_ERROR`, the marker is preserved, recovery is offered and no POST is issued

#### Scenario: Resend after a complete consultation without the order

- **WHEN** an uncertain order is retried and the complete team listing does not contain it
- **THEN** the portal clears the marker, checks items, prices and credit again, and POSTs once with the same `Idempotency-Key`, and an acceptance ends in `SENT_TO_ERP`

#### Scenario: Price change found while resending after an empty consultation

- **WHEN** the consultation is complete without the order and the current ERP prices differ from the saved ones
- **THEN** the order returns to `DRAFT` with the price review, as in a new submission, and no POST is issued

#### Scenario: No budget to resend after an empty consultation

- **WHEN** the consultation is complete without the order but the remaining budget does not allow a POST
- **THEN** the order is in `SEND_ERROR` with `order-send-unavailable`, the marker is cleared and the next action is `retry-send`

#### Scenario: Recover a stale sending state

- **WHEN** a process stops while sending and at least 60 seconds have passed since the last claim
- **THEN** the status read offers recovery, and overlapping recovery requests cannot dispatch or finalize twice

#### Scenario: Preserve reviewed prices on a different ERP total

- **WHEN** a valid ERP acceptance reports a total or line price different from the actor's review
- **THEN** the order is recorded as sent with the authoritative ERP total, the reviewed total and line prices are preserved for comparison, and the acceptance history records the reviewed amount, ERP amount and their difference even when line differences offset each other

#### Scenario: Publish the order submission contract

- **WHEN** the API description is generated
- **THEN** it describes authenticated submission and status reads, revision and confirmation inputs, accepted and retryable states, the typed conflict responses, and the `order-erp-refused` outcome with its `reasons`

## ADDED Requirements

### Requirement: Translated ERP refusal returns the order to draft

When the ERP refuses a submission with a `422`, the system SHALL return the order to `DRAFT`, clear the dispatch marker, record the outcome `order-erp-refused` and respond 409 with Problem Details type `urn:distrilux:problem:order-erp-refused`. The outcome SHALL carry `reasons`, a list without duplicates of `{ code, productId }` where `code` is `customer`, `product`, `quantity`, `items` or `other` and `productId` is a UUID or null. The reasons SHALL be derived only from the `campo` of the ERP error entries and SHALL NOT include the ERP `mensagem`, which is neither stored nor returned.

The field mapping SHALL be: `cliente` to `customer`; `itens[N].produto` or `itens.N.produto` to `product` with the product ID of the N-th submitted item; the same forms ending in `quantidade` to `quantity` with that product ID; `itens`, or an index that does not exist in the submitted items, to `items` with a null product ID; any other field to `other` with a null product ID. A refusal without usable error entries, or with an unreadable body, SHALL yield a single `{ code: "other", productId: null }`. The status read SHALL keep returning the outcome until the draft is edited or sent again. The next send of the order SHALL repeat the item, price and credit checks.

#### Scenario: Refusal naming a product

- **WHEN** the ERP answers 422 with an error whose field is `itens[1].produto`
- **THEN** the order is `DRAFT`, the API returns 409 `order-erp-refused` with `reasons` of `{ code: "product", productId: <second item's product> }`, and the history records `order-erp-refused`

#### Scenario: Refusal naming the customer

- **WHEN** the ERP answers 422 with an error whose field is `cliente`
- **THEN** the reasons are `[{ code: "customer", productId: null }]`

#### Scenario: Dotted index and quantity

- **WHEN** the ERP answers 422 with the fields `itens.0.quantidade` and `itens.0.quantidade` again
- **THEN** the reasons contain one `{ code: "quantity", productId: <first item's product> }`

#### Scenario: Unknown field or missing index

- **WHEN** the ERP answers 422 with fields `itens`, `itens[9].produto` and `observacao`
- **THEN** the reasons are `{ code: "items", productId: null }` once and `{ code: "other", productId: null }`

#### Scenario: Refusal without usable details

- **WHEN** the ERP answers 422 without `erros`, with an unreadable body or with a body that fails validation
- **THEN** the reasons are `[{ code: "other", productId: null }]`

#### Scenario: Keep the ERP message out

- **WHEN** the ERP refusal includes `mensagem` text
- **THEN** the text appears in no response, history entry, stored outcome or log

#### Scenario: Resend after adjusting the refused draft

- **WHEN** the actor edits the refused draft and submits it again
- **THEN** the system repeats item, price and credit checks, and dispatches again with the same `Idempotency-Key`

#### Scenario: Read the refusal after a reload

- **WHEN** an authorized actor reads the status of a refused draft before editing it
- **THEN** the read returns `DRAFT`, `nextAction` `none` and the `order-erp-refused` outcome with the same `reasons`, without contacting the ERP
