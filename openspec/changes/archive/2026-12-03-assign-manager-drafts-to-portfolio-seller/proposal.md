## Why

The requirement owner decided that an order built by a manager belongs to the seller of the customer's portfolio, and that a seller works with every draft of the customers currently in their portfolio. The current contract stores manager drafts without a seller and hides them from the portfolio seller, and a portfolio move leaves an existing draft unreachable to any seller.

## What Changes

- A manager-created draft is assigned to the customer's portfolio seller at creation. It has no assigned seller only when the customer has no portfolio seller.
- Seller access to listing, reading and editing drafts follows the customer's current portfolio, regardless of the seller recorded on the order. A seller who receives a customer through a portfolio move can open its existing drafts, and the previous seller can no longer open them.
- Seller-created drafts, replay identity, manager access, item rules and status rules are unchanged.
- The seller recorded on an order is not reassigned when the portfolio changes. Aligning it before submission belongs to S2-06.

### In Scope

- Assignment of manager-created drafts and portfolio-based seller access in the `orders` capability.
- Tests, change summary and ADR-0010 update.

### Out of Scope

- Updating `orders.seller_id` during portfolio reconciliation.
- Credit enforcement (S2-04) and ERP submission (S2-06).
- Web changes, handled in the web builder change.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `orders`: Seller assignment of manager-created drafts and portfolio-based seller access to drafts.

## Impact

- **API:** Paths, request bodies and response schemas stay the same. `sellerId` in draft detail and item-save responses now holds the portfolio seller for manager drafts and stays nullable for customers without one. OpenAPI only changes if descriptions change.
- **Database:** No migration. The nullable `seller_id` and `created_by_id` added by the previous change are reused.
- **Security:** Seller access remains limited to the seller's current portfolio (RN-08). Inaccessible drafts keep returning the generic 404.
- **Observability:** No change.
- **Documentation:** ADR-0010 and the change summary record the new assignment rule.
