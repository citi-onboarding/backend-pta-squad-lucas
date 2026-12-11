import { describe, expect, it } from "vitest";

import { createOpenApiDocument } from "../../shared/http/openapi.js";
// Only the orders module entry point, as the contract generator imports it.
import "./orders.openapi.js";

describe("finance approval OpenAPI contract", () => {
  const paths = createOpenApiDocument().paths ?? {};

  it.each([
    ["/api/v1/orders/{id}/forward", "post"],
    ["/api/v1/orders/finance-queue", "get"],
    ["/api/v1/orders/{id}/approve", "post"],
    ["/api/v1/orders/{id}/reject", "post"],
  ])("lists %s %s", (path, method) => {
    expect(
      (paths[path] as Record<string, unknown> | undefined)?.[method],
    ).toBeDefined();
  });
});
