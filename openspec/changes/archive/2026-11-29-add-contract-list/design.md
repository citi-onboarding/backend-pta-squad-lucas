## Context

See `proposal.md` for motivation and scope, and `specs/contract-list/spec.md` for the behavior. Existing pieces: `getContractStatus(endDate, noticeDays, today)` in `src/modules/contracts/contract-status.ts` (local-time calendar `Date`, returns the deadline only for `NOTIFY_BY`); Prisma models `Contract` (`endDate` and `startDate` are `DateTime`, `minVolumeCents` in cents, `file` optional) and `Customer` (unique `erpId`, several required ERP fields); the ERP sync, which upserts `Customer` by `erpId` and overwrites all of its fields; `prisma/seed.ts`, which already seeds users with `upsert`. F01 (`S1-04-auth-roles`) is not merged, so no session or role guard exists on `develop`.

## Goals / Non-Goals

**Goals:**

- A list that is deterministic under a fixed day, ordered by urgency, with the deadline on every row.
- Layers as in `docs/architecture.md`: schemas, repository, use case, router, OpenAPI, all inside `src/modules/contracts/`, wired in `src/app`.
- Everything except the access guard works on `develop` today.

**Non-Goals:**

- Display text, legend, filters, pagination.
- Any change to `getContractStatus` or to the schema.

## Decisions

### Layering and dependency injection

A repository (Prisma, read-only) returns contracts with their customer. A use case (`list contracts`) receives the repository and a clock through its constructor, computes deadline, status and days, sorts, and returns plain data. The router validates the response with Zod and answers. `createApp` composes them and accepts an optional clock for tests. The module imports nothing from other modules.

- Alternative: sort in SQL. Rejected because the deadline is derived (end date minus notice days); computing it in the use case keeps one RN-11 formula and is trivial for the expected volume.

### Notice deadline for every row

The use case computes the deadline with `subDays(endDate, noticeDays)` for all rows and uses `getContractStatus` only for the status kind. The design of `add-contract-status-calculation` listed this as an open risk; it is closed here without changing that function.

- Alternative: extend `getContractStatus` to always return the deadline. Rejected: it would modify an unarchived change and its spec for no gain.

### Reference day in America/Recife

The clock is `() => Date` returning an instant. The use case converts it to the Recife calendar day (year, month, day taken with `Intl.DateTimeFormat` and `timeZone: "America/Recife"`) and builds a local-time `Date` for that day, which is what `getContractStatus` expects. Stored `DateTime` values are read through their UTC calendar day (`getUTCFullYear/Month/Date`) and rebuilt as local-time dates before any arithmetic, so the server time zone never moves a day. The seed stores contract dates at UTC midnight.

- Alternative: set the process `TZ`. Rejected: global, fragile in containers, hides the rule.
- Alternative: add `date-fns-tz`. Rejected: a new dependency for a conversion `Intl` already does.

### Response shape

A bare array (like `GET /api/v1/sync/runs`) of `{ id, number, customer: { code, name }, endDate, noticeDays, noticeDeadline, autoRenew, hasAmendment, status: { kind }, daysUntilDeadline }`, dates as `YYYY-MM-DD`, schema as a strict Zod object. `daysUntilDeadline` is negative after the deadline. Status labels stay in the web client.

- Alternative: ISO date-time strings. Rejected: contract dates are calendar days; a time and zone would invite the day shift the design above avoids.

### Seed and customers (decided by João)

`Customer` is normally created by the ERP sync, which overwrites every field, and a contract needs a customer row. Decision: the seed upserts each customer by `erpId` with `update: {}` (create only when missing), filling the required fields from the prototype data (name, CNPJ, city, state, segment, `ACTIVE`, credit limit in cents), so a later or earlier sync is never fought by the seed. Contracts are upserted by `number`; their update branch rewrites the contract terms so a re-run repairs drift. Alternatives: seed contracts only for customers already synchronized (fails on an empty database); create customers with placeholder fields (hides wrong data).

### Contract document path (decided by João)

No convention exists. Decision: `file` is `contracts/<number>.pdf` (the format already used in the storage integration test), documented as a path with no stored file, because the PDF stays out of scope. Alternative: `null`.

### Authorization last

`MANAGER`-only access is the final task group. It needs the session and role guard of F01, which is on `S1-04-auth-roles`. The tasks mark it blocked; it starts after this branch is rebased on that work. Until then the route is mounted without a guard only in tests and local work, and MUST NOT be released without it.

## Risks / Trade-offs

- [The list is public on `develop` until the guard lands.] → The guard is a named, blocked task group; the change is not archived or released without it.
- [A day shift if a conversion is missed.] → Dedicated scenarios for late evening in Recife and for a server time zone different from Recife.
- [Seeded customer data is a prototype copy, not ERP data.] → Created only when missing; the ERP sync replaces it.
- [Rebase conflicts with F01 in `create-app.ts`, `openapi.json` and the lockfile.] → Group 5 begins with the rebase and regenerates `openapi.json` instead of merging it by hand.
