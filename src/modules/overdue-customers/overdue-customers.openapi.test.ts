import { describe, expect, it } from "vitest";

import { createOpenApiDocument } from "../../shared/http/openapi.js";
import "./overdue-customers.openapi.js";

describe("overdue customers OpenAPI contract", () => {
  it("documents GET /api/v1/overdue-customers with sellerId query and response fields", () => {
    const document = createOpenApiDocument();
    const operation = document.paths?.["/api/v1/overdue-customers"]?.get;

    expect(operation).toBeDefined();
    expect(operation?.responses?.["200"]).toBeDefined();

    const serialized = JSON.stringify(document);
    for (const field of [
      "sellerId",
      "overdueCents",
      "maxDaysLate",
      "receivables",
      "daysLate",
    ]) {
      expect(serialized).toContain(`"${field}"`);
    }
  });

  it("documents 400, 401, and 403 Problem Details responses", () => {
    const operation =
      createOpenApiDocument().paths?.["/api/v1/overdue-customers"]?.get;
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
      400: { content: problem },
      401: { content: problem },
      403: { content: problem },
    });
  });
});
