import { describe, expect, it } from "vitest";

import { createOpenApiDocument } from "../../shared/http/openapi.js";
import "./dashboard.openapi.js";

describe("dashboard monthly revenue OpenAPI contract", () => {
  it.each([
    { suffix: "", fields: ["months", "month", "totalCents"] },
    {
      suffix: "/{month}",
      fields: [
        "month",
        "totalCents",
        "bySeller",
        "categoryBreakdown",
        "coverage",
        "amountCents",
      ],
    },
  ])(
    "publishes monthly-revenue$suffix with authentication and output schema",
    ({ suffix, fields }) => {
      const document = createOpenApiDocument();
      const operation =
        document.paths?.[`/api/v1/dashboard/monthly-revenue${suffix}`]?.get;
      expect(operation).toMatchObject({
        security: [{ bearerAuth: [] }, { cookieAuth: [] }],
        responses: {
          200: {
            content: { "application/json": { schema: expect.any(Object) } },
          },
          401: { content: { "application/problem+json": expect.any(Object) } },
          403: { content: { "application/problem+json": expect.any(Object) } },
        },
      });
      const schema = JSON.stringify({
        operation,
        schemas: document.components?.schemas,
      });
      for (const field of fields) expect(schema).toContain(`"${field}"`);
      if (suffix)
        expect(operation?.parameters).toContainEqual(
          expect.objectContaining({
            name: "month",
            in: "path",
            required: true,
          }),
        );
    },
  );
});

describe("dashboard weekly revenue OpenAPI contract", () => {
  it("documents GET /api/v1/dashboard/weekly-revenue with weekStart query and response fields", () => {
    const document = createOpenApiDocument();
    const operation = document.paths?.["/api/v1/dashboard/weekly-revenue"]?.get;

    expect(operation).toBeDefined();
    expect(operation?.responses?.["200"]).toBeDefined();

    const serialized = JSON.stringify(document);
    for (const field of [
      "weekStart",
      "weekEnd",
      "previousWeekStart",
      "previousWeekEnd",
      "totalCents",
      "previousWeekCents",
      "changePct",
      "bySeller",
      "byState",
    ]) {
      expect(serialized).toContain(`"${field}"`);
    }
  });

  it("documents Bearer and cookie security plus 400, 401, and 403 Problem Details responses", () => {
    const operation =
      createOpenApiDocument().paths?.["/api/v1/dashboard/weekly-revenue"]?.get;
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

  it("documents GET /api/v1/dashboard/summary with revenue, overdue, churnRisk, and 401/403 security responses", () => {
    const document = createOpenApiDocument();
    const operation = document.paths?.["/api/v1/dashboard/summary"]?.get;
    const problem = {
      "application/problem+json": {
        schema: { $ref: "#/components/schemas/Problem" },
      },
    };

    expect(operation).toBeDefined();
    expect(operation?.security).toEqual([
      { bearerAuth: [] },
      { cookieAuth: [] },
    ]);
    expect(operation?.responses).toMatchObject({
      200: expect.any(Object),
      401: { content: problem },
      403: { content: problem },
    });

    const serialized = JSON.stringify(document);
    for (const field of [
      "revenue",
      "overdue",
      "churnRisk",
      "customerCount",
      "totalOverdueCents",
      "highCount",
      "mediumCount",
    ]) {
      expect(serialized).toContain(`"${field}"`);
    }
  });
});
