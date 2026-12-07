## 1. Specification

- [x] 1.1 Write the proposal and the `admin-access` delta for the first administrator bootstrap.
- [x] 1.2 Run `openspec validate railway-deploy --strict --no-interactive`.

## 2. Red

- [x] 2.1 Write the unit tests of `bootstrapAdmin` for the four scenarios of the delta.

## 3. Green

- [x] 3.1 Implement `src/app/bootstrap-admin.ts` and the `src/bootstrap-admin.ts` entrypoint.
- [x] 3.2 Add `railway.json`, move the Prisma CLI to production dependencies and build its engine in the runtime image.

## 4. Refactor and closure

- [x] 4.1 Run `pnpm verify`, `pnpm build` and build the image, then run the migrations, the bootstrap and the API from it.
- [ ] 4.2 Write `docs/changes/railway-deploy.md` from the template before archiving.
