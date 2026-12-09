## 1. SDD

- [x] 1.1 Write the proposal, the design and the `churn-risk-prediction` delta spec.

## 2. Red

- [x] 2.1 Developer writes the contract tests in `data/tests/test_churn_weekly_cron.py` (schedule, image, start command order, no restart, manual-only workflow).
- [x] 2.2 Run them and confirm they fail because the cron files do not exist yet.

## 3. Green

- [x] 3.1 Add `data/Dockerfile` and `data/railway.json`.
- [x] 3.2 Make `.github/workflows/churn-risk-weekly.yml` manual only.
- [x] 3.3 Run the data tests until they pass, and add the new test file to the CI data job.

## 4. Refactor

- [x] 4.1 Not applicable: configuration only, no code to restructure.

## 5. Consolidation

- [x] 5.1 Write ADR-0019 and `docs/changes/churn-weekly-railway-cron.md`, and index both.
- [x] 5.2 Run `pnpm verify`, `pnpm format:check` and `openspec validate --all --strict`.
- [ ] 5.3 Create the Railway cron service from `data/railway.json` with `DATABASE_URL=${{Postgres.DATABASE_URL}}` and trigger one run.
