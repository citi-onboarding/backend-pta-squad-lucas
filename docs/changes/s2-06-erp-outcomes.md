---
change_id: s2-06-erp-outcomes
date: 2026-12-04
status: in-progress
owners: [João]
tags: [orders, erp, submission, retries]
related_adrs: [ADR-0013]
openspec_change: openspec/changes/archive/2026-12-04-s2-06-erp-outcomes/
---

# Retry, refusal and resend for ERP order submissions

## Objective

Align the order send flow with the card: the ERP POST retries without
duplicating, an ERP refusal returns the draft with translatable reasons, and an
order that provably never reached the ERP can be sent again.

## Change made

The ERP adapter posts up to 3 times with the same body and `Idempotency-Key`,
waits at most 500 ms between attempts and returns a classified result:
accepted, refused, not created or uncertain. The send service maps each result
to a fenced finalization with its history entry in the same transaction. A new
module function turns the `campo` of the ERP errors into reasons and never reads
the message text. The consultation after a possible dispatch now distinguishes a
complete list without the order, which clears the dispatch marker and resends in
the same request. The session budget clock can be injected for tests.

## Resulting behavior

- A 429, 503, network error or timeout is retried inside the budget with the
  same key and body, so the ERP holds one order.
- A 422 returns the order to `DRAFT` with outcome `order-erp-refused`, a 409
  problem with `reasons` and a history entry with that reason. The next send
  repeats the item, price and credit checks.
- A 400, a 401, a persistent 429 or 503 without an ambiguous attempt, or a
  spent budget before any attempt leaves `SEND_ERROR` with
  `order-send-unavailable` and `retry-send`.
- A network error or timeout without a later answer, a 409, an invalid 2xx or an
  unexpected status leaves `SEND_ERROR` with `order-send-uncertain` and
  `reconcile`.
- A complete listing without the order resends with the same key after checking
  prices and credit again. A changed price returns to `DRAFT` with the review.

## Impact

- The 409 problem and the stored and read outcomes gain `order-erp-refused` and
  `reasons`; `openapi.json` is regenerated. The web must handle the new code,
  because a 422 no longer reports `order-send-uncertain`.
- No database migration. ADR-0013 records the policy and its risks: replay and
  retention of the key, listing visibility, the effect of a 422 and the
  vocabulary of `campo`.
- A synchronous send can take about one second longer when the ERP is unstable.

## Validations executed

Local binaries were used because `corepack pnpm` is unavailable offline.

- `prettier --check .`, `tsc --noEmit`, `eslint .`: passed.
- Unit suite (`vitest run`, integration excluded): 50 files and 674 tests passed.
  `tests/architecture`: 3 passed.
- `openspec validate --all --strict`: 24 passed, including
  `s2-06-erp-outcomes`. `check-openapi` and `check-agent-skills`: passed.
- Coverage run, build, integration in three shards and the container check:
  see `contexto/tarefas/evidencias/s2-06-erp-outcomes-consolidacao-backend.txt`.
- Duplicate-send evidence with the verbose reporter:
  `contexto/tarefas/evidencias/s2-06-envio-duplo.txt`.

## Related artifacts

- [Proposal](../../openspec/changes/archive/2026-12-04-s2-06-erp-outcomes/proposal.md)
- [Design](../../openspec/changes/archive/2026-12-04-s2-06-erp-outcomes/design.md)
- [Tasks](../../openspec/changes/archive/2026-12-04-s2-06-erp-outcomes/tasks.md)
- [Orders delta spec](../../openspec/changes/archive/2026-12-04-s2-06-erp-outcomes/specs/orders/spec.md)
- [Order state storage delta spec](../../openspec/changes/archive/2026-12-04-s2-06-erp-outcomes/specs/order-state-storage/spec.md)
- [ADR-0013](../adr/0013-reconcile-uncertain-erp-order-submissions.md)
- [Order send change](s2-06-order-send.md)

## Usage

Call `POST /api/v1/orders/{id}/send` as before. Read `outcome.reasons` on the 409
`order-erp-refused` problem or on `GET /api/v1/orders/{id}/send`. The reason
codes are `customer`, `product`, `quantity`, `items` and `other`, each with a
nullable `productId`.

## Implementation notes

- The real ERP has not confirmed same-content replay, key retention, immediate
  listing visibility or the side effects of a 422. The simulated ERP replays by
  key. See ADR-0013.
- The delta specs were synchronized into `openspec/specs/` and the change was archived before publication.
