## 1. SDD

- [x] 1.1 Write proposal, finance-approval spec and design
- [x] 1.2 Validate the change with `openspec validate s3-07-finance-approval --strict`

## 2. Red

- [x] 2.1 Developer writes unit tests in `src/modules/orders/order-finance.service.test.ts` for forward, approve and reject transitions, roles, text rules and history entries
- [x] 2.2 Developer writes integration tests in `src/app/create-app-finance-approval.integration.test.ts` for the routes, queue, single ERP dispatch, ERP unavailable, inactive customer, concurrent approval, 403 for other roles, and the tracked detail fields
- [x] 2.3 Run the new tests and confirm they fail for the missing behavior

## 3. Green

- [x] 3.1 Add the finance schemas, OpenAPI paths and problem types
- [x] 3.2 Implement `OrderFinanceService` and its repository (forward, queue, reject, approve)
- [x] 3.3 Add `sendApproved` and the approval rule to `OrderSendService`
- [x] 3.4 Register the routes and wire the service in `create-app.ts`
- [x] 3.5 Add `justification` and `rejectionReason` to the tracked order detail
- [x] 3.6 Regenerate `openapi.json` and run the new tests until they pass

## 4. Refactor

- [x] 4.1 Simplify the new code without changing behavior and keep the tests green

## 5. Consolidation

- [x] 5.1 Run `pnpm format:check`, `pnpm verify`, `pnpm test:coverage`, `pnpm build` and `pnpm test:integration`
- [x] 5.2 Write `docs/changes/s3-07-finance-approval.md` and evaluate an ADR

## 6. Forward without a stored refusal (found in the demonstration)

- [x] 6.1 Update the spec and design (D1b)
- [x] 6.2 Red: unit and integration tests for the ERP check in the forward
- [x] 6.3 Green: credit check dependency in the finance service
- [x] 6.4 Run the gates again and update the change document

## 7. PR review fixes (correcao-pr, 11/12)

- [x] 7.1 Update the spec and design (D10 to D12)
- [x] 7.2 Red: forward with pending price review (missing, different, matching confirmation), forward of a draft failing the item checks, stored block replaced under the lock
- [x] 7.3 Red: approval voided by a return to `DRAFT`; unit tests of the approval rule (approved after the last draft, voided by a later draft, kept across `SEND_ERROR`)
- [x] 7.4 Red: `FINANCE` on `POST` and `GET /:id/send` of an approved order answers `403` with no ERP request
- [x] 7.5 Red: OpenAPI test for the four finance paths
- [x] 7.6 Green: forward body, checks and lock; OpenAPI import; regenerate `openapi.json`
- [x] 7.7 Refactor if needed, then run the gates and update the change document (ADR-0022, gate numbers)

## 8. Only finance resends an approved order (Lucas, 11/12)

- [x] 8.1 Update the spec and design (D13 to D15)
- [ ] 8.2 Red: unit tests for the approval resuming `SEND_ERROR`, interrupted `SENDING` and `APPROVED` without a new approval entry, `409` for an unapproved `SEND_ERROR`, and the seller or manager send refused with `order-finance-resend`
- [ ] 8.3 Red: unit tests for the queue entries (`status`, `nextAction`, approved orders listed, unapproved or sent orders left out) and for `financeApproved` in the send result
- [ ] 8.4 Red: integration tests for the finance retry after an unavailable ERP (one ERP order, no new approval entry), the seller send refused with no ERP request, the seller status read, and the queue listing the approved `SEND_ERROR` order
- [ ] 8.5 Green: approval states, send claim refusal, queue repository and entry fields, `financeApproved`; regenerate `openapi.json`
- [ ] 8.6 Refactor if needed, then run the gates and update the change document and ADR-0022
