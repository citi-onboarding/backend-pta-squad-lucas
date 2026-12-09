## Why

Production on Railway has never recalculated the churn risk: the weekly GitHub
Actions workflow fails every Monday because it has no `DATABASE_URL` secret, and
the production database has no public endpoint for it to reach. ADR-0014 left
open where the weekly run lives in deployed environments. The manager's "Clientes
em risco" list stays empty or frozen until the recalculation runs next to the
database.

## What Changes

- A Railway cron service built from `data/Dockerfile` and configured by
  `data/railway.json` runs `churn_features` and then `churn_model` every Monday at
  06:00 UTC (03:00 America/Recife), over Railway's private network.
- `.github/workflows/churn-risk-weekly.yml` keeps only `workflow_dispatch`, so it
  stops failing every week; it can still run against a reachable database.
- ADR-0019 records the decision; the change summary documents the setup.
- Non-goals: no change to the model, features, bands, thresholds or stored data;
  no change to the API; the one-off spreadsheet load stays a manual CLI run (the
  spreadsheets are not in the repository).

## Capabilities

### New Capabilities

<!-- None. -->

### Modified Capabilities

- `churn-risk-prediction`: adds where the weekly recalculation runs in a deployed
  environment (next to the database, without exposing it).

## Impact

- **API:** none.
- **Database / migrations:** none; the cron writes `churn_features` and
  `churn_risks` as the CLI already does.
- **Security:** the database keeps no public endpoint; the cron reads
  `DATABASE_URL` as a reference to the Postgres service, never a copied secret.
- **Observability:** each run is a Railway cron execution with its logs; a failed
  run shows as failed.
- **Documentation:** ADR-0019, `docs/changes/churn-weekly-railway-cron.md`.
