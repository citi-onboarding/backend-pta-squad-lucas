---
change_id: churn-weekly-railway-cron
date: 2026-12-09
status: in-progress
owners: [Lucas Cavalcanti]
tags: [churn, deployment, railway]
related_adrs: [ADR-0019, ADR-0014]
openspec_change: openspec/changes/churn-weekly-railway-cron/
---

# Weekly churn recalculation as a Railway cron service

## Objective

Recalculate the churn risk every week in production, where the GitHub Actions
schedule could never reach the database, without exposing the database.

## Change made

- `data/Dockerfile`: Python 3.13 slim image with the pinned
  `data/requirements.txt` and only `data/pipeline`; no spreadsheet.
- `data/railway.json`: config as code of the cron service — `cronSchedule`
  `0 6 * * 1`, start command `churn_features && churn_model`,
  `restartPolicyType` `NEVER`.
- `.github/workflows/churn-risk-weekly.yml`: manual only.
- `data/tests/test_churn_weekly_cron.py`, run by the CI data job, holds these
  files to that contract.

## Resulting behavior

- Every Monday at 06:00 UTC the cron service recalculates the features and the
  risk bands of active customers, over the private network.
- A failed feature step stops the run before the model.
- The GitHub workflow no longer fails every week; it still runs by hand.

## Impact

No API, schema or data contract change. Production needs the cron service created
once (see Usage). Until then risks are only recalculated by hand.

## Validations executed

- `python -m pytest data/tests/test_churn_weekly_cron.py`: 5 failed before the
  files existed (Red), then passed with the other data tests (146 passed; the 3
  PostgreSQL data tests need a local Prisma install and are not in the CI job).
- `pnpm verify` and `openspec validate --all --strict`: see the pull request.

## Related artifacts

- Proposal, design, delta spec and tasks: `openspec/changes/churn-weekly-railway-cron/`
- ADRs: [ADR-0019](../adr/0019-weekly-churn-recalculation-as-railway-cron.md),
  [ADR-0014](../adr/0014-churn-risk-model.md)

## Usage

In the Railway project, once:

1. New service from this GitHub repository, branch `main`.
2. Settings → Config-as-code path: `data/railway.json`.
3. Variables: `DATABASE_URL=${{Postgres.DATABASE_URL}}`.
4. Run it once from the Cron Runs tab to confirm it succeeds.

The one-off spreadsheet load stays a manual run:
`python -m data.pipeline.load_history --database-url <url>`, from a machine that
has the spreadsheets in `data/raw`.

## Implementation notes

- The history load writes one row per statement; over a public proxy it takes
  about 20 minutes for the current spreadsheets.
