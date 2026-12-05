## Context

See `proposal.md` for the motivation. The archived `s2-06-order-send` change and ADR-0013 (`Proposed`) hold the current policy: the POST is a single attempt, every non-2xx answer is uncertain, and after a possible dispatch the retry only consults the team listing. The service already has the claim, the 60-second lease, the `sendAttempt` fence, a dispatch marker committed before the POST, atomic history, price review and ERP credit checks. The ERP OpenAPI copy documents for `POST /v1/pedidos`: required `Idempotency-Key`; 201, 400 (key missing), 401 (invalid API key), 409 (key reused with other content), 422 (invalid parameters), 429 and 503 with `Retry-After`; errors as `application/problem+json` with optional `erros: [{ campo, mensagem }]`.

## Goals / Non-Goals

**Goals:** Retry the POST safely, classify each final outcome by what it proves about the ERP state, translate a definitive refusal into structured reasons, and let an order that provably never reached the ERP be sent again.

**Non-Goals:** A worker or automatic background resend, schema or migration changes, storing ERP message text, and any guarantee the ERP does not document.

## Decisions

1. **Classified POST result.** `postOrder` returns a discriminated result instead of `ErpOrder | null`: `accepted` (with the order), `refused` (with the parsed reasons input), `not-created`, or `uncertain`. The service maps each to a finalization. Alternative considered: keep `null` and branch on logged status. Rejected because the service needs the distinction to pick the status, marker and outcome.
2. **Retry loop in the adapter.** The loop lives next to `erpGet`'s policy in `src/shared/erp`, up to 3 attempts, same body and same key. Wait is `min(Retry-After or backoff, 500 ms)`. Each attempt starts only if `canPost()` (at least 3 s left of the 18 s ERP budget) holds. Redirects are never followed (`redirect: "manual"` semantics, a 3xx is an unexpected status). Request bodies, keys and response bodies are never logged. Alternative: retry in the service. Rejected to keep HTTP concerns in `src/shared`.
3. **Retry only what the ERP asked or what proves nothing.** 429, 503, network error and timeout are retried. 400, 401, 409, 422 and other statuses are final on the first answer.
4. **Classification.** The table below is the contract. An ambiguous attempt (network error or timeout) taints the whole POST: a later 429/503 does not prove the earlier attempt did not create the order, so it stays uncertain. A definitive later answer (201, 422) overrides the taint, because 201 is a match and 422 refuses the same content. A 409 stays uncertain because it implies some request with that key was stored, and the portal cannot prove its content.

   | Final observation                                    | Result      | Status, outcome, marker, next action                                 |
   | ---------------------------------------------------- | ----------- | -------------------------------------------------------------------- |
   | 201 with a valid body matching this order            | accepted    | `SENT_TO_ERP`                                                        |
   | 422                                                  | refused     | `DRAFT`, `order-erp-refused`, marker cleared, `none`                 |
   | 400, 401                                             | not created | `SEND_ERROR`, `order-send-unavailable`, marker cleared, `retry-send` |
   | 429 or 503 on the last attempt, no ambiguous attempt | not created | same as above                                                        |
   | Budget exhausted before any attempt started          | not created | same as above                                                        |
   | Network or timeout without later definitive answer   | uncertain   | `SEND_ERROR`, `order-send-uncertain`, marker kept, `reconcile`       |
   | 409, invalid or non-matching 2xx body, other status  | uncertain   | same as above                                                        |

5. **Reasons are derived from `campo` only.** The 422 body is parsed with a Zod problem schema (`erros` optional, `campo` and `mensagem` strings). Parsing failures and empty `erros` give `other`. `mensagem` is validated but discarded. A pure function maps `campo` plus the ordered list of submitted product IDs to a deduplicated reasons list. Dedup key is `code` and `productId`. Alternative: pass `mensagem` to the web. Rejected: free text could carry personal data, is not a contract and would need storage.
6. **Refusal storage.** The refusal reuses the existing outcome storage as `order-erp-refused` with `reasons` serialized in the existing outcome field, so no migration is needed. The finalization is fenced by `sendAttempt`, sets `DRAFT`, clears the marker and writes the history entry (reason `order-erp-refused`) in one transaction. The draft revision is unchanged until the actor edits it, and an edit clears the obsolete outcome as it does for other outcomes.
7. **Resend after a complete empty consultation.** With the marker present, the service lists first. Match found and valid: accept. Listing complete and no match: clear the marker with the fenced write and run the new-send path in the same request (price check, credit, marker commit, POST with the same key). If `canPost()` is false after the consultation, finalize as `order-send-unavailable` with `retry-send`. A listing that fails, is incomplete or ambiguous stays uncertain with no POST. Alternative: require a second click after the empty consultation. Rejected because the card asks for a resend without duplicating, and the consultation already proves absence at that moment.
8. **Idempotency premise.** A resend with the same key relies on the ERP deduplicating by key or on the listing proving absence. Both are documented only partially (see Risks), so a POST is never repeated while the listing is inconclusive.
9. **ADR.** Update ADR-0013 (still `Proposed`, same branch) instead of creating a new one. The policy change and the risks below are recorded there during consolidation.

## API payloads

The 200 status contract of `s2-06-order-send` is unchanged except for the new outcome. The web mirrors this section.

`outcome` (in the GET and in any successful or stored read) gains the code below. Its other fields are unchanged.

```json
{
  "code": "order-erp-refused",
  "reasons": [
    { "code": "product", "productId": "6f1c0a9e-3b53-4c1e-9d8a-1f0d7e2a4b11" },
    { "code": "customer", "productId": null }
  ]
}
```

| Field                 | Wire type                                                                                  |
| --------------------- | ------------------------------------------------------------------------------------------ |
| `reasons`             | Non-empty array without duplicates (equal `code` and `productId`) of `{ code, productId }` |
| `reasons[].code`      | `customer`, `product`, `quantity`, `items` or `other`                                      |
| `reasons[].productId` | UUID string, or null (always null for `customer`, `items`, `other`)                        |

The POST 409 problem uses type `urn:distrilux:problem:order-erp-refused`, status 409, a fixed `title` and `detail` without ERP text, and the top-level extension `reasons` with the same shape:

```json
{
  "type": "urn:distrilux:problem:order-erp-refused",
  "title": "The ERP refused the order",
  "status": 409,
  "detail": "The ERP refused the order. Adjust the draft and send it again.",
  "reasons": [
    { "code": "quantity", "productId": "6f1c0a9e-3b53-4c1e-9d8a-1f0d7e2a4b11" }
  ]
}
```

A refused order reads as `status: "DRAFT"`, `nextAction: "none"`, a current `draftRevision` and `outcome` as above. History gains an entry `{ previousStatus: "SENDING", nextStatus: "DRAFT", reason: "order-erp-refused" }`. `order-send-unavailable` (503) and `order-send-uncertain` (503) keep their shape and `nextAction` values `retry-send` and `reconcile`. The web maps the codes to Portuguese text; the API sends no Portuguese message.

## Risks / Trade-offs

- The ERP documents no replay of the same `Idempotency-Key` with the same content, and no key retention period. A retried POST could create a second order if the ERP ignores the key for same-content replays, or the key could expire before a later resend. Mitigation: retries stay inside one 18 s budget, the listing is consulted before any later POST, and the match on `referenciaPortal` still detects duplicates after the fact.
- The listing may not show an order immediately. A complete listing without the order is not a proof of absence if visibility is delayed. Mitigation: the same key on the resend, so a conforming ERP answers with the existing order or a 409 (uncertain), and the residual risk is stated in ADR-0013. The ERP owner should confirm the listing consistency.
- The ERP does not document whether a 422 leaves side effects. Treating it as a refusal assumes none. Mitigation: a resend repeats the same key, and a later 409 or a listing match is handled as uncertain or accepted.
- A 429 or 503 followed by a network error can hide a created order. Mitigation: any ambiguous attempt makes the outcome uncertain.
- The field names in `erros[].campo` are not an enumerated contract. Unknown names map to `other`, so a vocabulary change degrades the message, not the safety.
- Retries consume part of the 18 s budget and delay the response. Mitigation: 500 ms cap per wait and the `canPost` check.

## Migration Plan

No database migration. Deploy the backend before the web, because the old web already handles unknown 409 types generically but cannot show the reasons. The previous behavior is restored by reverting the adapter and service; stored `order-erp-refused` outcomes of a rolled-back version would read as drafts without outcome after the edit rule clears them. The OpenAPI document is regenerated from the same schemas.
