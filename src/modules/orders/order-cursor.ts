import { z } from "../../shared/http/openapi-zod.js";

// The last order of a page: where the next one continues.
const cursorPositionSchema = z.strictObject({
  // PostgreSQL has no year zero and would refuse it in the query.
  createdAt: z.iso.datetime().refine((value) => !value.startsWith("0000")),
  id: z.uuid(),
});

export type CursorPosition = z.infer<typeof cursorPositionSchema>;

export function encodeCursor(position: CursorPosition): string {
  return Buffer.from(JSON.stringify(position)).toString("base64url");
}

function decodeCursor(cursor: string): unknown {
  try {
    return JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
  } catch {
    return undefined;
  }
}

// A cursor grants no access, so it is checked for shape only. Any fault is
// reported on the parameter itself.
export const cursorSchema = z
  .string()
  .transform((cursor, context) => {
    const position = cursorPositionSchema.safeParse(decodeCursor(cursor));
    if (!position.success) {
      context.addIssue({ code: "custom", message: "Invalid cursor" });
      return z.NEVER;
    }
    return position.data;
  })
  .openapi({ type: "string" });
