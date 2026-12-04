## 1. SDD

- [x] 1.1 Record the owner's decisions: manager drafts go to the portfolio seller, customers without a seller are allowed, and access follows the current portfolio without reassigning stored orders.
- [x] 1.2 Validate the change strictly before starting Red.

## 2. Red

- [x] 2.1 Write the integration tests: manager draft assigned to the portfolio seller, manager draft without a seller, seller lists, reads and edits a manager draft, portfolio move transfers access and denies the previous seller. Replace the test that hid unassigned drafts from sellers.
- [x] 2.2 Run the focused tests and record the expected failures. Three cases failed as expected (portfolio move, manager draft with a portfolio seller, seller access to manager and unassigned drafts); 68 passed.

## 3. Green

- [x] 3.1 Assign the customer's portfolio seller to manager drafts at creation.
- [x] 3.2 Decide seller list, read and edit access from the customer's current portfolio only.
- [x] 3.3 Rerun the focused tests and report the results. The orders suite passed 71 of 71 after aligning the earlier list scenario with the modified requirement.

## 4. Refactor

- [x] 4.1 Review the access checks for duplication while keeping the tests green. Removed the unused seller filter from the draft list and the order seller from the access type; 71 of 71 orders tests passed.

## 5. Consolidation

- [x] 5.1 Run `pnpm format:check`, `pnpm verify`, `pnpm test:coverage`, `pnpm build`, `pnpm test:integration` and strict OpenSpec validation.
- [x] 5.2 Update ADR-0010 and write the change summary.
