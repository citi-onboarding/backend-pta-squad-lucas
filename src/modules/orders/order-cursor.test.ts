import { describe, expect, it } from "vitest";

import { cursorSchema, encodeCursor } from "./order-cursor.js";

// Characterization: these were added when the cursor moved to its own file and
// passed from the start. The API behavior is covered by the integration tests.
describe("order cursor (characterization)", () => {
  const position = {
    createdAt: "2026-11-01T12:34:56.789Z",
    id: "00000000-0000-4000-8000-000000000001",
  };
  const encoded = (text: string) => Buffer.from(text).toString("base64url");

  it("reads back the position it encoded", () => {
    expect(cursorSchema.parse(encodeCursor(position))).toEqual(position);
  });

  it.each([
    ["empty text", ""],
    ["text that is not JSON", encoded("not json")],
    ["JSON that is not an object", encoded("null")],
    [
      "a missing ID",
      encoded(JSON.stringify({ createdAt: position.createdAt })),
    ],
    ["an extra field", encodeCursor({ ...position, extra: 1 } as never)],
    ["an invalid date", encodeCursor({ ...position, createdAt: "today" })],
    ["an invalid ID", encodeCursor({ ...position, id: "1" })],
  ])("refuses %s with one issue on the cursor itself", (_case, cursor) => {
    const result = cursorSchema.safeParse(cursor);

    expect(result.error?.issues).toMatchObject([
      { path: [], message: "Invalid cursor" },
    ]);
  });
});
