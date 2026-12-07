import { z } from "zod";

import type { Database } from "../shared/database/create-database.js";
import { hashPassword } from "../shared/security/password.js";

const bootstrapAdminSchema = z.object({
  ADMIN_NAME: z.string().trim().min(1),
  ADMIN_EMAIL: z.email().max(254).toLowerCase(),
  // Same rules as accepting an invitation: bcrypt ignores bytes past 72.
  ADMIN_INITIAL_PASSWORD: z
    .string()
    .min(8)
    .refine((value) => Buffer.byteLength(value, "utf8") <= 72, {
      message: "ADMIN_INITIAL_PASSWORD must be at most 72 bytes in UTF-8.",
    }),
});

export type BootstrapAdminResult = "skipped" | "exists" | "created";

type BootstrapDatabase = Pick<Database, "user">;

// Creates the first administrator of an empty deployment. It never changes an
// existing user, so the initial password is not restored on every deploy.
export async function bootstrapAdmin(
  database: BootstrapDatabase,
  input: NodeJS.ProcessEnv,
): Promise<BootstrapAdminResult> {
  if (!input.ADMIN_EMAIL) return "skipped";

  const admin = bootstrapAdminSchema.parse(input);
  const existing = await database.user.findUnique({
    where: { email: admin.ADMIN_EMAIL },
    select: { id: true },
  });
  if (existing) return "exists";

  await database.user.create({
    data: {
      name: admin.ADMIN_NAME,
      email: admin.ADMIN_EMAIL,
      role: "ADMIN",
      passwordHash: await hashPassword(admin.ADMIN_INITIAL_PASSWORD),
    },
  });
  return "created";
}
