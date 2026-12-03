## Context

The original S2-01 stores assignment and creation identity in one field, `Order.sellerId`. A manager does not have a seller portfolio. The existing draft create call uses the authenticated user, customer ID and order ID to make retries idempotent.

## Goals / Non-Goals

**Goals:** Keep seller and portfolio authorization intact, allow managers to use the draft workflow across customers and preserve actor-specific replay without assigning a seller to manager-created orders.

**Non-Goals:** Manual seller assignment, customer-detail navigation, changes to credit rules or ERP submission.

## Decisions

1. Pass the authenticated actor and role from the HTTP layer. Enable the order/catalog guard for sellers and managers. Keep customer/assignment checks for sellers and scope the manager's list to the requested customer and `DRAFT`. Keep the edit status check inside the existing order-row transaction for both roles.
2. Drop the required constraint on `orders.seller_id` and keep its current foreign key and restrictive deletion behavior. Add a separate nullable `created_by_id` reference to users so requests can identify the creator without assigning a seller. Store the actor on new drafts. For pre-existing seller drafts, resolve replay identity from the recorded seller when no creator is present. Avoid a data backfill that would infer creator as historical audit data.
3. Match replay by order ID, customer and effective creator. The manager's broader permission to open and edit orders grants access to the saved draft but does not make another actor's create attempt a valid replay.
4. Keep the seller field's name and include a nullable UUID in draft detail and item saves. Generate OpenAPI from the same schema. Keep the creator internal.

## Risks / Trade-offs

- Downstream clients that assume a seller UUID would reject an unassigned draft. Update the web client and communicate the nullability to S2-04 and S2-06. ERP submission policy for unassigned orders remains with S2-06.
- Historical seller drafts have no explicit creator value. The existing seller value preserves the prior replay behavior. A manager-created order retains its seller assignment when edited, including an empty assignment.

## Migration Plan

Add a forward-only migration and regenerate Prisma. Apply it before running the updated backend. Deploy the updated web validator before exposing null-valued responses to existing browser clients, and enable the manager workflow when both versions are available. If reverting, disable the manager flow first and retain the schema and data for unassigned drafts. Restoring the old non-null constraint would require a separate decision about those rows.
