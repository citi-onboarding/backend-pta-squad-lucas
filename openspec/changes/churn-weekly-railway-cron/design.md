## Context

The pipeline is Python (ADR-0006, ADR-0014) and must stay out of the Node.js
image. Production runs on Railway with the backend and PostgreSQL on a private
network; the database has no TCP proxy. The existing weekly workflow runs on
GitHub-hosted runners, outside that network.

## Goals / Non-Goals

**Goals:**

- Run the weekly recalculation automatically in production without exposing the
  database.
- Keep one definition of the run: features first, then the model, and stop at
  the first failure.

**Non-Goals:**

- Changing the model, the features or the stored contract.
- Automating the spreadsheet load, which is a one-off with files kept outside
  the repository.

## Decisions

### D1: A Railway cron service next to the database

- **Choice:** a second service from the same repository, with config as code in
  `data/railway.json` (`cronSchedule` `0 6 * * 1`, `restartPolicyType` `NEVER`,
  start command `churn_features && churn_model`) and its own image
  `data/Dockerfile` (Python 3.13 slim, pinned `data/requirements.txt`, only
  `data/pipeline`). `DATABASE_URL` is set as `${{Postgres.DATABASE_URL}}`.
- **Rejected:** keeping GitHub Actions, which needs a permanent public database
  endpoint and the connection string with its password as a repository secret.

### D2: The GitHub workflow becomes manual only

- **Choice:** drop `schedule`, keep `workflow_dispatch`, so a missing secret no
  longer fails a run every Monday, and a manual run is still possible.
- **Rejected:** deleting the workflow, which removes the manual path for other
  environments.

## Risks / Trade-offs

- **The service must be created once in Railway** (pointing to
  `data/railway.json`); until then nothing runs → the change summary lists the
  steps.
- **A cron run that fails is only visible in Railway** → the cron execution
  shows as failed, and the risk list keeps showing `calculatedAt`, so stale risk
  is noticed (`RN-20`).
