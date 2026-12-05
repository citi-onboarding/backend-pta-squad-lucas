## Context

The ERP adapter classifies POST outcomes. The order service already retains the dispatch marker for uncertain outcomes and validates the order identity before recording a successful send.

## Goals / Non-Goals

**Goals:** Enforce the documented success status at the ERP boundary.

**Non-Goals:** Change portal response schemas, storage or the retry policy.

## Decisions

Check for HTTP 201 in the adapter before parsing an acceptance. Route all other success statuses through the existing uncertain result. Doing this in the order service would expose ERP HTTP details beyond the adapter without changing the intended outcome.

## Risks / Trade-offs

An unexpected success status requires reconciliation. This preserves the opportunity to confirm the order without relying on an undocumented response.

## Migration Plan

Deploy with the existing backend rollout. The correction introduces no migration and can be rolled back with the application.
