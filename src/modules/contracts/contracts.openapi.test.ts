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
});
