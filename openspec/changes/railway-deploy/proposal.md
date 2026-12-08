## Why

The system is going to production on Railway from the `main` branch. A fresh
production database must hold only real ERP data, so the prototype seed (fake
sellers, customers and contracts) cannot run there, yet someone must be able to
sign in to invite the rest of the team.

## What Changes

- Add an administrator bootstrap that runs before each deploy, after the
  migrations, and creates one `ADMIN` user from `ADMIN_NAME`, `ADMIN_EMAIL` and
  `ADMIN_INITIAL_PASSWORD` when no user has that e-mail. It never changes an
  existing user and does nothing when `ADMIN_EMAIL` is unset.
- Add `railway.json`: Dockerfile build, pre-deploy `prisma migrate deploy` plus
  the bootstrap, health check on `/health/live`.
- Move the Prisma CLI to production dependencies and build its migration engine
  in the runtime image, so migrations run from the deployed image.
- Remove the BuildKit cache mounts, which Railway's builder rejects.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `admin-access`: the first administrator of an empty deployment is created
  from the deployment settings.

## Impact

- API: none. Database: no migration. Seed: unchanged and never run in production.
- Security: the initial password is a deployment secret, hashed with bcrypt and
  never logged; it is not restored after the administrator changes it.
- Observability: the bootstrap logs only its result (`skipped`, `exists`, `created`).
- Out of scope: the mobile app, custom domains, loading the ERP history
  (`data/pipeline`) and the web deploy (its own repository).
