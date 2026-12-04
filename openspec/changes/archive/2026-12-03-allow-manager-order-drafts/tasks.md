## 1. SDD

- [x] 1.1 Record the approved manager workflow, null seller assignment, and compatibility with the existing seller and replay contract.
- [x] 1.2 Review the spec and design and validate the change strictly before starting Red.

## 2. Red

- [x] 2.1 Add HTTP integration cases for manager creation with and without a portfolio seller, active customer validation, retry and cross-actor conflicts, manager listing and editing, seller isolation, and non-draft status.
- [x] 2.2 Add storage and generated OpenAPI cases for the nullable seller assignment and retained foreign-key behavior. Run the focused tests and record expected failures.

## 3. Green

- [x] 3.1 Add the forward migration and regenerate the Prisma client. Preserve the existing seller references and record new draft creators independently.
- [x] 3.2 Apply the actor-specific rules to all draft endpoints and active catalog search. Update response validation and regenerate OpenAPI.
- [x] 3.3 Rerun the focused tests and report the observed results.

## 4. Refactor

- [x] 4.1 Review authorization and replay for duplication. João waived a separate refactor after Green.

## 5. Consolidation

- [x] 5.1 Run formatting, verify, coverage, build, integration, container and strict OpenSpec gates.
- [x] 5.2 Confirm the nullable contract with the web implementation, record rollout implications for S2-04 and S2-06, and write the change summary and ADR.
