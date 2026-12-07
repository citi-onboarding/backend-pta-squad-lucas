import { describe, expect, it } from "vitest";

import { createOpenApiDocument } from "../../shared/http/openapi.js";
import "./contracts.openapi.js";

describe("contracts OpenAPI contract", () => {
  it("documents the list with its 200 answer and the entry fields", () => {
    const document = createOpenApiDocument();

    const operation = document.paths?.["/api/v1/contracts"]?.get;
    expect(operation).toBeDefined();
    expect(operation?.responses?.["200"]).toBeDefined();
    const serialized = JSON.stringify(document);
    for (const field of [
      "noticeDeadline",
      "daysUntilDeadline",
      "hasAmendment",
      "autoRenew",
      "NOTICE_OVERDUE",
    ]) {
      expect(serialized).toContain(`"${field}"`);
    }
  });

  it("documents the manager-only access with 401 and 403 problem answers", () => {
    const operation = createOpenApiDocument().paths?.["/api/v1/contracts"]?.get;
    const problem = {
      "application/problem+json": {
        schema: { $ref: "#/components/schemas/Problem" },
      },
    };

    expect(operation?.security).toEqual([
      { bearerAuth: [] },
      { cookieAuth: [] },
    ]);
    expect(operation?.responses).toMatchObject({
      401: { content: problem },
      403: { content: problem },
    });
  });
});
