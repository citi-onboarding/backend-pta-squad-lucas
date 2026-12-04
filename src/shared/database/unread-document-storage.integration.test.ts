import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { userData } from "../../../tests/support/data-factories.js";
import {
  startTestDatabase,
  type TestDatabase,
} from "../../../tests/support/test-database.js";

let testDatabase: TestDatabase;

beforeAll(async () => {
  testDatabase = await startTestDatabase();
});

afterAll(async () => {
  await testDatabase.stop();
});

describe("the table of files not read", () => {
  it("has exactly the allowed columns and no place for the file or its content", async () => {
    const columns = await testDatabase.database.$queryRaw<
      { column_name: string }[]
    >`SELECT column_name FROM information_schema.columns WHERE table_name = 'unread_documents'`;

    expect(columns.map((column) => column.column_name).sort()).toEqual([
      "created_at",
      "id",
      "mime_type",
      "reason",
      "requested_by_id",
      "size_bytes",
    ]);
  });

  it("stores a record with a generated id and the current date", async () => {
    const { database } = testDatabase;
    const user = await database.user.create({ data: userData() });

    const before = Date.now();
    const created = await database.unreadDocument.create({
      data: {
        reason: "not_a_pdf",
        mimeType: "image/png",
        sizeBytes: 1234,
        requestedById: user.id,
      },
    });

    expect(created.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(created.createdAt.getTime()).toBeGreaterThanOrEqual(before - 5_000);
    expect(created).toMatchObject({
      reason: "not_a_pdf",
      mimeType: "image/png",
      sizeBytes: 1234,
      requestedById: user.id,
    });
  });

  it("accepts both reasons", async () => {
    const { database } = testDatabase;
    const user = await database.user.create({ data: userData() });

    for (const reason of ["not_a_pdf", "unreadable_pdf"] as const) {
      const created = await database.unreadDocument.create({
        data: {
          reason,
          mimeType: "application/pdf",
          sizeBytes: 10,
          requestedById: user.id,
        },
      });
      expect(created.reason).toBe(reason);
    }
  });

  it("rejects a reason that is not one of the two", async () => {
    const { database } = testDatabase;
    const user = await database.user.create({ data: userData() });

    await expect(
      database.$executeRaw`INSERT INTO unread_documents (id, reason, mime_type, size_bytes, requested_by_id)
        VALUES (${randomUUID()}, 'something_else', 'text/plain', 1, ${user.id})`,
    ).rejects.toThrow(/invalid input value for enum/i);
  });

  it("rejects a record of a user that does not exist", async () => {
    const { database } = testDatabase;

    await expect(
      database.unreadDocument.create({
        data: {
          reason: "not_a_pdf",
          mimeType: "text/plain",
          sizeBytes: 1,
          requestedById: randomUUID(),
        },
      }),
    ).rejects.toThrow(/foreign key/i);
  });
});
