## Context

The customer portfolio change introduced a shared transaction-scoped advisory lock acquired by seller registration and the sync write. Sync's transaction can run for up to 60 seconds. The registration transaction uses Prisma's five-second default and the web transport aborts the HTTP request at ten seconds. PostgreSQL contention reproduced a Prisma `P2028` and the API's unexpected failure path.

## Goals / Non-Goals

**Goals.** Give short overlaps time to finish, report sustained lock contention as a retryable API response, and preserve the atomic portfolio writes.

**Non-goals.** The sync's transaction budget, match rule, registration form and order API are outside this change.

## Decisions

### Bound the lock acquisition at the database

Use the existing advisory-lock key and the same transaction. Apply a two-second transaction-local PostgreSQL lock timeout to seller registration's acquisition and restore the normal lock setting after acquisition succeeds. The two-second budget leaves time for pool acquisition and the existing account, invitation and link writes before the browser's deadline. A timeout aborts the registration transaction before the first registration write. Keep the synchronization call on its existing lock path.

An expanded Prisma transaction timeout could outlive the browser request. Checking the lock immediately would reject even a short overlap. Waiting in PostgreSQL lets a short overlap complete without application polling and gives a definitive database outcome when the budget expires.

### Translate expected contention at the API boundary

Recognize PostgreSQL `55P03` from the bounded lock acquisition through the Prisma adapter. Let the transaction roll back and report a distinct temporary-contention outcome through the repository and use case. Present it as a safe `503` Problem Details response and describe it in the generated contract. Keep uniqueness conflicts and unexpected errors on their existing paths. The existing web error and form submission flow handle a retry without a client change.

## Risks / Trade-offs

- A long sync may postpone seller provisioning until the next administrator attempt. The response makes that retry explicit and the account remains absent until a successful registration.
- The error classification must distinguish a lock wait from arbitrary query failures. Verify it against the actual PostgreSQL and Prisma adapter path in integration tests.

## Migration Plan

Deploy the backend change with the portfolio implementation. The existing schema is sufficient. Reverting the follow-up restores the previous registration wait behavior. Update the proposed ADR-0008 and portfolio change documentation during consolidation.
