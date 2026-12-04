import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { userData } from "../../../tests/support/data-factories.js";
import {
  startTestDatabase,
  type TestDatabase,
} from "../../../tests/support/test-database.js";
import { createUnreadDocumentRepository } from "./triage.unread-documents.repository.js";

let testDatabase: TestDatabase;

beforeAll(async () => {
  testDatabase = await startTestDatabase();
});

afterAll(async () => {
  await testDatabase.stop();
});

describe("the repository of files not read", () => {
  it("stores exactly the entry it receives", async () => {
    const { database } = testDatabase;
    const user = await database.user.create({ data: userData() });

    await createUnreadDocumentRepository(database).record({
      reason: "unreadable_pdf",
      mimeType: "application/pdf",
      sizeBytes: 2048,
      requestedById: user.id,
    });

    const rows = await database.unreadDocument.findMany({
      where: { requestedById: user.id },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      reason: "unreadable_pdf",
      mimeType: "application/pdf",
      sizeBytes: 2048,
      requestedById: user.id,
    });
  });

  it("stores one row per refusal", async () => {
    const { database } = testDatabase;
    const user = await database.user.create({ data: userData() });
    const repository = createUnreadDocumentRepository(database);
    const entry = {
      reason: "not_a_pdf" as const,
      mimeType: "text/plain",
      sizeBytes: 5,
      requestedById: user.id,
    };

    await repository.record(entry);
    await repository.record(entry);

    expect(
      await database.unreadDocument.count({
        where: { requestedById: user.id },
      }),
    ).toBe(2);
  });

  it("fails, and stores nothing, for a user that does not exist", async () => {
    const { database } = testDatabase;
    const unknownUser = randomUUID();

    await expect(
      createUnreadDocumentRepository(database).record({
        reason: "not_a_pdf",
        mimeType: "text/plain",
        sizeBytes: 5,
        requestedById: unknownUser,
      }),
    ).rejects.toThrow();

    expect(
      await database.unreadDocument.count({
        where: { requestedById: unknownUser },
      }),
    ).toBe(0);
  });
});
