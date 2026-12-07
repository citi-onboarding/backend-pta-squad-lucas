import { describe, expect, it, vi } from "vitest";

import { verifyPassword } from "../shared/security/password.js";
import { bootstrapAdmin } from "./bootstrap-admin.js";

function fakeDatabase(existing: { id: string } | null = null) {
  const user = {
    findUnique: vi.fn().mockResolvedValue(existing),
    create: vi.fn().mockResolvedValue({}),
  };
  return { database: { user } as never, user };
}

const input = {
  ADMIN_NAME: " Ana Admin ",
  ADMIN_EMAIL: "Ana@Example.com",
  ADMIN_INITIAL_PASSWORD: "initial-password",
};

describe("bootstrapAdmin", () => {
  it("does nothing when no administrator is configured", async () => {
    const { database, user } = fakeDatabase();

    await expect(bootstrapAdmin(database, {})).resolves.toBe("skipped");
    expect(user.findUnique).not.toHaveBeenCalled();
  });

  it("creates the administrator with a hashed password", async () => {
    const { database, user } = fakeDatabase();

    await expect(bootstrapAdmin(database, input)).resolves.toBe("created");

    const data = user.create.mock.calls[0]?.[0].data;
    expect(data).toMatchObject({
      name: "Ana Admin",
      email: "ana@example.com",
      role: "ADMIN",
    });
    await expect(
      verifyPassword("initial-password", data.passwordHash),
    ).resolves.toBe(true);
  });

  it("leaves an existing user untouched", async () => {
    const { database, user } = fakeDatabase({ id: "user-1" });

    await expect(bootstrapAdmin(database, input)).resolves.toBe("exists");
    expect(user.create).not.toHaveBeenCalled();
  });

  it("rejects a short initial password without creating anyone", async () => {
    const { database, user } = fakeDatabase();

    await expect(
      bootstrapAdmin(database, { ...input, ADMIN_INITIAL_PASSWORD: "short" }),
    ).rejects.toMatchObject({
      issues: [
        expect.objectContaining({
          code: "too_small",
          path: ["ADMIN_INITIAL_PASSWORD"],
        }),
      ],
    });
    expect(user.create).not.toHaveBeenCalled();
  });
});
