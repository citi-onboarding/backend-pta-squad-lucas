import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import {
  createFakeErp,
  erpCustomer,
  required,
} from "../../tests/support/fake-erp.js";
import {
  startTestDatabase,
  type TestDatabase,
} from "../../tests/support/test-database.js";
import { PrismaErpSyncRepository } from "../modules/erp-sync/erp-sync.repository.js";
import { createErpSyncService } from "../modules/erp-sync/erp-sync.service.js";
import {
  createInvitationToken,
  digestInvitationToken,
} from "../modules/user-administration/invitation-token.js";
import { UserAdministrationRepository } from "../modules/user-administration/user-administration.repository.js";
import { UserAdministrationService } from "../modules/user-administration/user-administration.service.js";
import type { Database } from "../shared/database/create-database.js";

const SELLER_NAME = "Ana Souza ";

let testDatabase: TestDatabase;

beforeAll(async () => {
  testDatabase = await startTestDatabase();
});

afterAll(async () => {
  await testDatabase?.stop();
});

beforeEach(async () => {
  await testDatabase.database.$executeRawUnsafe(
    'TRUNCATE TABLE "users", "customers", "products", "sync_runs" CASCADE',
  );
});

// A view of the real database that holds the first transaction of an operation
// after all its statements ran and before it commits. The operation has then
// reconciled against what it could see and has published nothing yet, so a test
// decides exactly when the other operation runs, with no timers.
function pauseBeforeCommit() {
  let reach: () => void = () => undefined;
  let release: () => void = () => undefined;
  const reached = new Promise<void>((resolve) => {
    reach = resolve;
  });
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  let armed = true;
  const target = testDatabase.database;
  const database = new Proxy(target, {
    get(_, property) {
      const value: unknown = Reflect.get(target, property, target);
      if (property !== "$transaction") {
        return typeof value === "function"
          ? (value as (...args: unknown[]) => unknown).bind(target)
          : value;
      }
      return (
        work: (transaction: unknown) => Promise<unknown>,
        options: object,
      ) =>
        target.$transaction(async (transaction) => {
          const result = await work(transaction);
          if (armed) {
            armed = false;
            reach();
            await released;
          }
          return result;
        }, options);
    },
  });
  return { database, reached, release };
}

function track<T>(promise: Promise<T>) {
  const state = { settled: false };
  const done = promise.finally(() => {
    state.settled = true;
  });
  return { state, done };
}

// Waits until the operation has finished or PostgreSQL shows it waiting on a
// lock held by the paused one. Whatever the means of serialization, it is then
// as far as it can go. If neither is confirmed within the bound, the wait
// rejects, so the test fails in setup instead of releasing the barrier blindly.
async function waitUntilFinishedOrBlocked(state: { settled: boolean }) {
  await vi.waitFor(
    async () => {
      if (state.settled) {
        return;
      }
      const [row] = await testDatabase.database.$queryRaw<
        { blocked: number }[]
      >`SELECT count(*)::int AS blocked FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock'`;
      if (required(row).blocked === 0) {
        throw new Error("The operation is still running.");
      }
    },
    { timeout: 5_000, interval: 20 },
  );
}

function buildRegistration(database: Database) {
  const service = new UserAdministrationService(
    new UserAdministrationRepository(database),
    { generate: createInvitationToken, digest: digestInvitationToken },
    () => new Date(),
    () => Promise.resolve("instant-test-hash"),
  );
  return () =>
    service.registerUser({
      name: "Ana Souza",
      email: "ana@distrilux.com.br",
      role: "SELLER",
      erpSellerName: SELLER_NAME,
    });
}

// C1 is already imported with the seller's name; the ERP now also sends C2.
function buildSync(database: Database) {
  const fakeErp = createFakeErp({
    customers: [erpCustomer(1, { vendedor: SELLER_NAME })],
    products: [],
    receivables: [],
  });
  const service = createErpSyncService({
    erp: fakeErp.erp,
    repository: new PrismaErpSyncRepository(database),
    now: () => new Date(),
    logger: {
      info: () => undefined,
      warn: () => undefined,
      error: () => undefined,
    },
  });
  const run = async () => required(await service.startRun("MANUAL")).completion;
  return {
    run,
    sendSecondCustomer: () => {
      fakeErp.state.data.customers = [
        erpCustomer(1, { vendedor: SELLER_NAME }),
        erpCustomer(2, { vendedor: SELLER_NAME }),
      ];
    },
  };
}

async function expectBothCustomersLinkedToTheNewSeller() {
  const { database } = testDatabase;
  const seller = await database.user.findUniqueOrThrow({
    where: { email: "ana@distrilux.com.br" },
  });
  const customers = await database.customer.findMany({
    orderBy: { erpId: "asc" },
  });
  expect(customers.map(({ erpId, sellerId }) => [erpId, sellerId])).toEqual([
    ["C1", seller.id],
    ["C2", seller.id],
  ]);
  expect(customers.map((customer) => customer.erpSellerName)).toEqual([
    SELLER_NAME,
    SELLER_NAME,
  ]);
}

describe("customer portfolio when a seller registration overlaps a sync, with PostgreSQL", () => {
  it("links the customer the sync is still writing when the registration starts meanwhile", async () => {
    const { database } = testDatabase;
    await buildSync(database).run();
    const paused = pauseBeforeCommit();
    const sync = buildSync(paused.database);
    sync.sendSecondCustomer();
    const registerSeller = buildRegistration(database);
    try {
      const syncing = track(sync.run());
      await Promise.race([paused.reached, syncing.done]);
      // The sync is held before its commit, so the overlap is real.
      expect(syncing.state.settled).toBe(false);

      const registering = track(registerSeller());
      await waitUntilFinishedOrBlocked(registering.state);
      paused.release();

      const [run, registration] = await Promise.all([
        syncing.done,
        registering.done,
      ]);
      expect(run.result).toBe("SUCCESS");
      expect(registration.user.erpSellerName).toBe(SELLER_NAME);
    } finally {
      paused.release();
    }
    await expectBothCustomersLinkedToTheNewSeller();
  });

  it("links the customer a sync imports while the registration is still uncommitted", async () => {
    const { database } = testDatabase;
    const sync = buildSync(database);
    await sync.run();
    sync.sendSecondCustomer();
    const paused = pauseBeforeCommit();
    const registerSeller = buildRegistration(paused.database);
    try {
      const registering = track(registerSeller());
      await Promise.race([paused.reached, registering.done]);
      // The registration is held before its commit, so the overlap is real.
      expect(registering.state.settled).toBe(false);

      const syncing = track(sync.run());
      await waitUntilFinishedOrBlocked(syncing.state);
      paused.release();

      const [run, registration] = await Promise.all([
        syncing.done,
        registering.done,
      ]);
      expect(run.result).toBe("SUCCESS");
      expect(registration.user.erpSellerName).toBe(SELLER_NAME);
    } finally {
      paused.release();
    }
    await expectBothCustomersLinkedToTheNewSeller();
  });
});
