---
title: ADR-0020
status: proposed
date: 2026-12-10
owners: [Benja]
tags: [erp, customers, synchronization, data-model, concurrency, s3-09]
supersedes: null
superseded_by: null
---

# 0020: Record when each customer's ERP data was read, and never let older ERP data replace newer

## Context

Until sprint 3, only the 30-minute synchronization (ADR-0003) wrote ERP data, so the age of the data was "at most one cycle" and the last successful run was enough to describe it. Change `s3-09-customer-refresh` adds a second writer: a user can refresh one customer and its receivables from the ERP on demand, and the customer card must say when the data it shows was read ("Showing data from …").

Two writers of the same rows raise two questions that outlive this feature:

1. Where the "read at" time lives and what it means. `customers.updated_at` already exists, but it moves on writes that do not come from the ERP (the portfolio reconciliation of ADR-0008) and does not move when a synchronization finds no change.
2. What happens when the two writers overlap. A synchronization reads every ERP page first and writes minutes later; a refresh of one customer can read and write in between. Without a rule, the synchronization would overwrite the fresher refresh with the older data it read before.

## Decision

- Each customer has a nullable `erp_refreshed_at` column: the time the ERP read that produced its stored data **started**. It is a conservative bound: the data is at least that fresh.
- Every writer of ERP customer data sets it: a refresh to its read start; a synchronization to the run's start, for every customer it read successfully, whether or not the data changed. The synchronization stamps with an `UPDATE` of that one column, so `updated_at` keeps meaning "row content written".
- The time never moves back, and data read earlier never replaces data read later: inside the write transaction, under the existing portfolio advisory lock (shared by both writers, so the check and the write are atomic), a refresh whose read started before the stored time writes nothing, and a synchronization leaves out every customer, and that customer's receivables, whose stored time is later than the run's start.
- Any future writer of ERP customer or receivable data (for example a refresh of a whole portfolio) must follow the same two rules and take the same lock.

## Consequences

### Positive

- The card states the real age of its data, per customer, for both writers.
- Concurrent refresh and synchronization converge on the newest read, whatever order their transactions commit in, without blocking the user or failing the button while a synchronization runs.
- Two refreshes in different API instances stay correct as well; only ERP quota is spent twice.

### Negative

- The synchronization now runs one extra query and one `UPDATE` of up to every customer per run.
- The rule has to be kept by every future ERP writer; a writer that skips it can silently replace newer data.
- A customer refreshed during a synchronization keeps the refreshed state for that cycle even if the synchronization read later data for it within the same run window; the next run catches up.

## Alternatives considered

### Reuse `customers.updated_at`

Rejected: it answers "when was this row last written", moves on portfolio reconciliation and stays still on unchanged synchronizations, so it would show both false freshness and false staleness.

### Refuse a refresh while a synchronization runs

Rejected: the button would fail at random every 30 minutes, and it would not help with two refreshes in different instances.

### A separate table of refresh events

Rejected: one more join on every card read for a single timestamp, with no consumer for the history today.

## References

- OpenSpec change: `openspec/changes/s3-09-customer-refresh/` (design D6, D7)
- Change summary: `docs/changes/s3-09-customer-refresh.md`
- ADR-0002 (ERP access and retry policy), ADR-0003 (synchronization strategy), ADR-0008 (portfolio reconciliation and its lock)
