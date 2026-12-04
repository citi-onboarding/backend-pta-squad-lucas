## Why

Sellers and managers need to know whether a saved order fits the customer's credit before handing it off for submission. S2-06 needs the same rule against current ERP data because customer status and unpaid receivables can change after the draft was reviewed.

## What Changes

- Evaluate customer status first, then compare the committed order total in cents with the available credit. An active customer passes when the total is at or below the credit available.
- Include the decision in the existing order draft read and successful item replacement responses using the synchronized copy. Report the customer status or the exact amount over the limit as applicable.
- Provide a backend-only `checkCredit(order, 'erp')` that reads the current customer and, for an active customer, current receivables for the same credit decision. A check that cannot be completed cannot authorize submission.
- Order creation in the ERP, price confirmation, order status history, and the finance approval flow belong to S2-06 and US-008.

## Capabilities

### New Capabilities

### Modified Capabilities

- `orders` — Draft credit eligibility and the current-credit check consumed by submission.

## Impact

- API adds a structured `creditDecision` to draft detail and successful item replacement, with response validation and generated OpenAPI. The existing responses retain the order total and available credit.
- The existing actor authorization (the customer in the seller's current portfolio, whatever seller is recorded on the draft, or manager access) and draft editability are verified before the API returns a credit decision. A manager draft records the customer's portfolio seller and is unassigned only when there is none; the decision is the same in both cases. The ERP key and raw responses stay on the backend.
- The change uses the existing order, customer and receivable records. Database migration impact is none.
- ERP lookup failures use the existing safe diagnostics. The change summary records the submission handoff, test evidence and the existing ERP receivable history limit.
