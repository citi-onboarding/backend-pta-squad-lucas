import { readFileSync } from "node:fs";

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

describe("contract registration OpenAPI contract", () => {
  function registration() {
    const operation =
      createOpenApiDocument().paths?.["/api/v1/contracts"]?.post;
    if (operation === undefined) {
      throw new Error("POST /api/v1/contracts is not documented.");
    }
    return operation;
  }

  it("documents the JSON body with every registration field", () => {
    const requestBody = JSON.stringify(registration().requestBody);

    for (const field of [
      "number",
      "customerId",
      "startDate",
      "endDate",
      "noticeDays",
      "autoRenew",
      "hasAmendment",
      "paymentTerms",
      "minVolumeCents",
    ]) {
      expect(requestBody).toContain(`"${field}"`);
    }
  });

  it("documents 201, 400, 401, 403, 404, and 409 with manager credentials", () => {
    const operation = registration();

    expect(Object.keys(operation.responses ?? {}).sort()).toEqual([
      "201",
      "400",
      "401",
      "403",
      "404",
      "409",
    ]);
    expect(operation.security).toEqual([
      { bearerAuth: [] },
      { cookieAuth: [] },
    ]);
    expect(JSON.stringify(operation.responses?.["201"])).toContain(
      "ContractListItem",
    );
  });

  it("is in the committed openapi.json", () => {
    const committed = JSON.parse(
      readFileSync(new URL("../../../openapi.json", import.meta.url), "utf8"),
    ) as {
      paths: Record<string, { post?: { responses: Record<string, unknown> } }>;
    };

    expect(
      Object.keys(committed.paths["/api/v1/contracts"]?.post?.responses ?? {}),
    ).toHaveLength(6);
  });
});
