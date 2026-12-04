## 1. SDD

- [x] 1.1 Specify the on-request credit check and validate the change strictly

## 2. Red

- [x] 2.1 Add failing unit tests for `checkCredit(order, source)` in `credit-check.test.ts`
- [x] 2.2 Add failing integration tests for the endpoint, its access, ERP answers and API description

## 3. Green

- [x] 3.1 Move the rule to `credit-check.ts` and add the synchronized source
- [x] 3.2 Add the route, response validation and OpenAPI; regenerate `openapi.json`

## 4. Refactor

- [x] 4.1 Review duplication between draft reads and the check

## 5. Consolidation

- [x] 5.1 Run every gate and a live proof with a simulated ERP
- [x] 5.2 Revise ADR-0011 and write the change summary
