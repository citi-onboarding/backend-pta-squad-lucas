## 1. Specification

- [x] 1.1 Write the proposal and the `admin-access` delta for the first administrator bootstrap.
- [x] 1.2 Run `openspec validate railway-deploy --strict --no-interactive`.
  - `Change 'railway-deploy' is valid`.

## 2. Red

- [x] 2.1 Write the unit tests of `bootstrapAdmin` for the four scenarios of the delta and confirm they fail against a stub that throws `Not implemented`.
  - The implementation was first written together with the tests; the cycle was redone on request, with the implementation replaced by the stub.
  - First run: `3 failed | 1 passed (4)`. The weak-password test accepted any error, so it passed against the stub; it now requires a `too_small` issue on `ADMIN_INITIAL_PASSWORD` and no user created.
  - Second run: `4 failed (4)`, three with `promise rejected "Error: Not implemented" instead of resolving` and one expecting the validation issue.

## 3. Green

- [x] 3.1 Implement `src/app/bootstrap-admin.ts` and the `src/bootstrap-admin.ts` entrypoint.
  - Confirmed by Lucas before Green. The weak-password assertion matched the error text in field order, which Zod serializes the other way round; it now matches the issue object and still fails against the stub (`4 failed`). Against the implementation: `4 passed (4)`.
- [x] 3.2 Add `railway.json`, move the Prisma CLI to production dependencies and build its engine in the runtime image.

## 4. Refactor and closure

- [x] 4.1 Extract the new-password rule (8 characters, 72 UTF-8 bytes) shared by the bootstrap and the invitation acceptance into `src/shared/security/new-password-schema.ts`.
  - Confirmed by Lucas. Bootstrap tests `4 passed`; invitation integration tests `20 passed`; `openapi.json` unchanged apart from CRLF.
- [x] 4.2 Run `pnpm verify`, `pnpm build` and build the image, then run the migrations, the bootstrap and the API from it.
  - typecheck, lint, 724 unit tests, 3 architecture, OpenSpec 28/28, skills, Prettier and build passed. The unit run intermittently reports a Vitest fork worker exiting with no failed test; a rerun passes 60/60 files.
  - Container on an empty PostgreSQL: migrations applied, bootstrap `created` then `exists`, a 3-character password exited 1, zero customers, the admin signed in.
- [ ] 4.3 Write `docs/changes/railway-deploy.md` from the template before archiving.
