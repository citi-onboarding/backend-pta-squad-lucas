---
title: ADR-0019
status: accepted
date: 2026-12-09
owners: [Lucas Cavalcanti]
tags: [churn, deployment, railway, security, scheduling]
supersedes: null
superseded_by: null
---

# 0019: The weekly churn recalculation runs as a Railway cron service next to the database

## Context

[ADR-0014](0014-churn-risk-model.md) runs the churn model as a weekly Python batch
and left open where it runs in deployed environments: the GitHub Actions workflow,
which needs the database reachable from the internet, or a cron next to the
database. Production runs on Railway, and its PostgreSQL has no public endpoint.
The workflow has failed every Monday since it was added, because it has no
`DATABASE_URL` secret, so production never had a risk to show.

## Decision

1. In a deployed environment the weekly recalculation is a Railway cron service
   from this repository, configured as code in `data/railway.json`: every Monday
   at 06:00 UTC (03:00 America/Recife), `churn_features` and then `churn_model`,
   stopping at the first failure, never restarted until the next schedule.
2. Its image is `data/Dockerfile`: Python with the pinned
   `data/requirements.txt` and only `data/pipeline`. The Node.js image stays free
   of Python (ADR-0006).
3. The service reads `DATABASE_URL` as a reference to the Postgres service
   (`${{Postgres.DATABASE_URL}}`) over the private network. The database keeps no
   public endpoint for it.
4. `.github/workflows/churn-risk-weekly.yml` is manual only (`workflow_dispatch`),
   for an environment whose database a runner can reach.
5. The spreadsheet history load (`load_history`) is not scheduled: it is a
   one-off, run by hand, because the spreadsheets are kept outside the
   repository.

## Consequences

### Positive

- Production recalculates the risk every week without exposing the database or
  storing its password outside Railway.
- One definition of the run, in the start command, with the same order as the
  workflow.

### Negative

- The cron service is created once in Railway, pointing to `data/railway.json`,
  and its variable is set there; the repository cannot create it.
- A failed run is visible only in Railway's cron executions; the risk list keeps
  showing `calculatedAt`, so a stale risk still shows (`RN-20`).
- A second image to build and keep up to date.

## Alternatives considered

### GitHub Actions with a public database endpoint

Needs a permanent TCP proxy on the production database and its connection string,
with the password, as a repository secret. Rejected for the exposure.

### Running Python inside the backend image

Couples the API image to `scikit-learn` and its size, which ADR-0006 and ADR-0014
rejected.

## References

- [ADR-0014](0014-churn-risk-model.md), [ADR-0006](0006-historical-data-pipeline.md)
- OpenSpec change: `openspec/changes/churn-weekly-railway-cron/`
- Change summary: [`churn-weekly-railway-cron`](../changes/churn-weekly-railway-cron.md)
