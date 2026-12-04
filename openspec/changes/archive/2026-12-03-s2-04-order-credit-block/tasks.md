## 1. SDD

- [x] 1.1 Define the draft credit decision, the ERP verification contract, and the S2-06 handoff.
- [x] 1.2 Rebase the change onto the published S2-01 (backend PR #22, with PR #18 and S2-08 in develop) and add manager and unassigned-draft scenarios.
- [x] 1.3 Rebase onto develop after the S2-01 merge and align the access scenarios and tests with portfolio-based seller access.

## 2. Red

- [x] 2.1 Write failing unit tests for release below and at the limit, positive excess, negative available credit and precedence for every non-active customer status.
- [x] 2.2 Extend the draft integration suite for credit decisions on read and save, correction of an above-limit draft, persistence in `DRAFT`, manager access, drafts without an assigned seller, authorization and the OpenAPI response contract.
- [x] 2.3 Write tests using the ERP client's simulated HTTP transport for current status precedence, customer-scoped pagination and paid titles, equality, and unavailable verification for missing, invalid or incomplete data.
- [x] 2.4 Run the focused suites and record failures on the expected behavior assertions and the results of the existing authorization cases.

## 3. Green

- [x] 3.1 Share the credit rule between sources and attach the synchronized decision to authorized draft read and successful item replacement responses. Regenerate OpenAPI from the response schema.
- [x] 3.2 Implement the current ERP credit verification with the injected client and the same rule. Expose its result to the future S2-06 submission flow.
- [x] 3.3 Repeat the focused suites and record the results.

## 4. Refactor

- [x] 4.1 Review the credit and ERP boundaries for duplication. Apply only the approved refactor and repeat the focused tests.

## 5. Consolidation

- [x] 5.1 Run `pnpm format:check`, `pnpm verify` including typecheck and the OpenAPI check, `pnpm test:coverage`, `pnpm test:integration`, `pnpm build`, and strict OpenSpec validation.
- [x] 5.2 Verify the release and two block reasons with the web editor and the real local API, using seller and manager sessions and a simulated ERP transport where applicable.
- [x] 5.3 Write the change summary with the ERP history limit and test evidence. Evaluate the ADR need for the S2-06 contract using the close-change workflow.
