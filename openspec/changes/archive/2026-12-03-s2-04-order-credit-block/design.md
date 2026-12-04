## Context

The S2-01 draft responses already carry the committed total and the available credit calculated from synchronized receivables. Access follows the actor rules of the orders spec: a seller reaches every draft of the customers in their current portfolio; a manager reaches any customer and draft. A manager draft records the portfolio seller and is unassigned only when the customer has none ([ADR-0010](../../../../docs/adr/0010-separate-draft-authorship-from-seller-assignment.md)). See [ADR-0009](../../../../docs/adr/0009-draft-order-identity-and-edit-to-send-boundary.md) for the saved-order boundary and [the available-credit spec](../../../specs/available-credit/spec.md) for the calculation and its historical data limit.

## Goals / Non-Goals

**Goals.** Use one credit rule for the draft response and the ERP pre-submission check. Give the web a typed result and keep authorization and order transitions with their existing owners.

**Non-goals.** S2-06 owns the submission endpoint, final price snapshot, edit-to-send concurrency and order history. S2-04 performs credit verification only.

## Decisions

### Evaluate the saved order in the existing draft response

Keep one pure `evaluateCredit` rule for a normalized customer status, order total and available credit. The decision gives status precedence. It compares signed integer cents, accepts equality and calculates a positive excess when credit is insufficient. Both sources use `getAvailableCreditCents` for RN-01. A separate preview route would add a request and allow the displayed credit decision and the saved total to come from different draft snapshots.

Add the required `creditDecision` property to the response schema for draft reads and successful item replacements. Keep the existing `totalCents` and `availableCreditCents` fields. Use a discriminated union with these shapes:

```typescript
type CreditDecision =
  | { kind: "allowed" }
  | {
      kind: "customer-not-active";
      customerStatus: "BLOCKED" | "INACTIVE" | "PROSPECT";
    }
  | { kind: "insufficient-credit"; excessCents: number };
```

Read the customer status with the existing draft projection. After the existing actor authorization and draft editability checks, return the decision with the same saved data used for the response amounts. The decision does not depend on the actor or on `sellerId`. Keep draft saves successful for both business blocks. Validate the response and regenerate `openapi.json` from the schema.

### Verify current credit with the existing ERP transport

Expose the backend-only `checkCredit(order, 'erp')` entry point from the orders capability with the ERP dependency injected through application composition. The order input carries the ERP customer code and the total of the order snapshot supplied by S2-06. Reuse the existing ERP client, schemas and retry policy. Read `/v1/clientes/{codigo}` first, validate the record and normalize its status. For `ACTIVE`, read `/v1/titulos` filtered by `cliente` through the last page and calculate available credit from those receivables. Validate the matched customer and scoped page records before using them. A title number received more than once makes the read incomplete, even when the count matches the announced total. Local draft operations use synchronized data and do not contact the ERP.

Use the same decision kinds for a completed current check. For an amount block, supply the current available credit and order total alongside the excess so the caller can explain the refusal. Keep an unavailable verification result distinct from the business decisions and outside the HTTP draft schema. An ERP error, missing customer record or invalid or incomplete data leaves the caller without clearance to submit. Reusing the synchronized result after an ERP failure could authorize an order that has become ineligible.

S2-06 calls this check with the total it will actually submit and coordinates the snapshot with the order-row boundary from ADR-0009. That task owns the response to a concurrent edit or a later price change and records any order transition.

## Risks / Trade-offs

- Live verification uses the shared ERP quota. Scope the reads to the customer's code and request receivables only for an active customer.
- The ERP only exposes receivables issued from 2026-10-01 onward. The existing documentation must carry forward that older unpaid receivables can be absent from the available-credit calculation.
- The web schema will require `creditDecision`. Deploy the compatible backend before the updated web build. The existing S2-01 web decoder can read the additive backend response.

## Migration Plan

Use the current database schema. Release the backend response before the web consumer. If rolling both back, roll back the web build first.
