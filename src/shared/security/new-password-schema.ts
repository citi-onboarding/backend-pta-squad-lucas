import { z } from "zod";

// Password chosen by a person: at least 8 characters, and at most 72 bytes in
// UTF-8 because bcrypt ignores the bytes after that.
export const newPasswordSchema = z
  .string()
  .min(8)
  .refine((value) => Buffer.byteLength(value, "utf8") <= 72, {
    message: "Password must be at most 72 bytes in UTF-8.",
  });
