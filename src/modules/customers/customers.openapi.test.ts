import { describe, expect, it } from "vitest";

import { createOpenApiDocument } from "../../shared/http/openapi.js";
// The router brings the module's OpenAPI registration with it.
import "./customers.router.js";

function searchOperation() {
  return createOpenApiDocument().paths?.["/api/v1/customers"]?.get;
}

describe("customers OpenAPI contract", () => {
  it("documents GET /api/v1/customers with q and the result fields", () => {
    const operation = searchOperation();

    expect(operation).toBeDefined();
    expect(operation?.parameters).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "q", in: "query" }),
      ]),
    );
    expect(operation?.responses?.["200"]).toBeDefined();
    const serialized = JSON.stringify(createOpenApiDocument());
    for (const field of ["customers", "cnpj", "segment", "seller"]) {
      expect(serialized).toContain(`"${field}"`);
    }
  });

  it("documents 400, 401 and 403 Problem Details responses", () => {
    const operation = searchOperation();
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
