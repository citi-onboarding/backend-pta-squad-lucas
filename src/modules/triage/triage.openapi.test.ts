import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { createOpenApiDocument } from "../../shared/http/openapi.js";
import "./triage.openapi.js";

function triageOperation() {
  const operation = createOpenApiDocument().paths?.["/api/v1/triage"]?.post;
  if (operation === undefined) {
    throw new Error("POST /api/v1/triage is not documented.");
  }
  return operation;
}

function responseOf(status: string): unknown {
  return triageOperation().responses?.[status];
}

describe("document triage OpenAPI contract", () => {
  it("documents the operation with bearer or cookie credentials", () => {
    const operation = triageOperation();

    expect(operation.security).toEqual([
      { bearerAuth: [] },
      { cookieAuth: [] },
    ]);
  });

  it("says in the summary that only sellers and managers may call it", () => {
    expect(triageOperation().summary).toContain("(sellers and managers only)");
  });

  it.each([
    ["401", "Session credentials are required"],
    ["403", "Seller or manager role is required"],
  ])("describes the %s response as '%s'", (status, description) => {
    expect(responseOf(status)).toMatchObject({ description });
  });

  it("documents a multipart body with one binary file in the field file", () => {
    const body = triageOperation().requestBody as {
      content: Record<string, { schema: unknown }>;
    };

    const multipart = body.content["multipart/form-data"];
    expect(multipart).toBeDefined();
    const schema = JSON.stringify(multipart?.schema);
    expect(schema).toContain('"file"');
    expect(schema).toContain('"binary"');
  });

  it.each(["200", "400", "401", "403", "413", "422", "502", "503", "504"])(
    "documents the %s response",
    (status) => {
      expect(responseOf(status)).toBeDefined();
    },
  );

  it.each(["400", "401", "403", "413", "422", "502", "503", "504"])(
    "documents the %s response as Problem Details",
    (status) => {
      const response = responseOf(status) as {
        content?: Record<string, unknown>;
      };

      expect(response.content?.["application/problem+json"]).toBeDefined();
    },
  );

  it("documents the result with its classifications, outcomes, and step kinds", () => {
    const success = JSON.stringify(responseOf("200"));

    for (const value of [
      "classification",
      "reason",
      "customer",
      "notes",
      "steps",
      "order",
      "contract",
      "other",
      "confirmed",
      "needs_choice",
      "not_found",
      "read",
      "query",
      "conclusion",
    ]) {
      expect(success).toContain(`"${value}"`);
    }
  });

  it("documents the contract proposal with its fields and warning codes", () => {
    const success = JSON.stringify(responseOf("200"));

    for (const value of [
      "contractProposal",
      "asWritten",
      "proposed",
      "warnings",
      "statesAutomaticRenewal",
      "amendments",
      "noticeDeadline",
      "minVolumeCents",
      "missing",
      "not_converted",
      "end_date_from_term",
      "start_date_from_signing",
      "amendment_applied",
      "amendment_order_uncertain",
      "end_before_start",
    ]) {
      expect(success).toContain(`"${value}"`);
    }
  });

  it("has the contract proposal in the committed openapi.json", () => {
    const committed = readFileSync(
      new URL("../../../openapi.json", import.meta.url),
      "utf8",
    );

    expect(committed).toContain('"contractProposal"');
    expect(committed).toContain('"amendment_order_uncertain"');
  });

  it("documents the order proposal, with its lines, items, total, customer checks, and alerts", () => {
    const success = JSON.stringify(responseOf("200"));

    for (const value of [
      "orderProposal",
      "asWritten",
      "candidates",
      "printedUnitPriceCents",
      "priceDiffers",
      "unitMatches",
      "items",
      "lineIndexes",
      "needsSumConfirmation",
      "proposedTotalCents",
      "customerChecks",
      "availableCreditCents",
      "overdueCount",
      "alerts",
      "linked",
      "needs_choice",
      "not_found",
      "inactive_product",
      "unit_mismatch",
      "invalid_quantity",
      "customer_not_active",
      "over_credit_limit",
      "overdue_receivables",
      "price_differs",
    ]) {
      expect(success).toContain(`"${value}"`);
    }
  });

  it("documents no credit, overdue, or contract status outside the order proposal", () => {
    const response = responseOf("200") as {
      content: {
        "application/json": {
          schema: { properties: Record<string, unknown> };
        };
      };
    };
    const outside = {
      ...response.content["application/json"].schema.properties,
    };
    const contractProposal = JSON.stringify(outside.contractProposal);
    delete outside.orderProposal;
    delete outside.contractProposal;

    expect(Object.keys(outside).sort()).toEqual([
      "classification",
      "customer",
      "notes",
      "reason",
      "steps",
    ]);
    expect(JSON.stringify(outside)).not.toMatch(/credit|overdue|noticeStatus/i);
    expect(contractProposal).not.toMatch(/credit|overdue|noticeStatus/i);
  });

  it("never mentions the model key or any secret", () => {
    const document = JSON.stringify(createOpenApiDocument());

    expect(document).not.toMatch(/ANTHROPIC_API_KEY|sk-ant/);
  });

  it("is in the committed openapi.json, with every documented status", () => {
    const committed = JSON.parse(
      readFileSync(new URL("../../../openapi.json", import.meta.url), "utf8"),
    ) as {
      paths: Record<string, { post?: { responses: Record<string, unknown> } }>;
    };

    const operation = committed.paths["/api/v1/triage"]?.post;

    expect(Object.keys(operation?.responses ?? {}).sort()).toEqual([
      "200",
      "400",
      "401",
      "403",
      "413",
      "422",
      "502",
      "503",
      "504",
    ]);
  });

  it("has the order proposal in the committed openapi.json", () => {
    const committed = readFileSync(
      new URL("../../../openapi.json", import.meta.url),
      "utf8",
    );

    expect(committed).toContain('"orderProposal"');
    expect(committed).toContain('"customerChecks"');
  });

  it.each(["generate-openapi.ts", "check-openapi.ts"])(
    "is registered by scripts/%s, so the generated and the checked documents include it",
    (script) => {
      const source = readFileSync(
        new URL(`../../../scripts/${script}`, import.meta.url),
        "utf8",
      );

      expect(source).toContain("triage/triage.openapi.js");
    },
  );
});

function runsOperation() {
  const operation = createOpenApiDocument().paths?.["/api/v1/triage/runs"]?.get;
  if (operation === undefined) {
    throw new Error("GET /api/v1/triage/runs is not documented.");
  }
  return operation;
}

describe("triage run history OpenAPI contract", () => {
  it("Contract lists the route and its statuses: 200, 400, 401, and 403", () => {
    expect(Object.keys(runsOperation().responses ?? {}).sort()).toEqual([
      "200",
      "400",
      "401",
      "403",
    ]);
  });

  it("documents the operation with bearer or cookie credentials", () => {
    expect(runsOperation().security).toEqual([
      { bearerAuth: [] },
      { cookieAuth: [] },
    ]);
  });

  it("ends the summary with (administrators only)", () => {
    expect(runsOperation().summary).toMatch(/\(administrators only\)$/);
  });

  it.each([
    ["401", "Administrator credentials are required"],
    ["403", "Administrator role is required"],
  ])("describes the %s response as '%s'", (status, description) => {
    expect(runsOperation().responses?.[status]).toMatchObject({ description });
  });

  it.each(["400", "401", "403"])(
    "documents the %s response as Problem Details",
    (status) => {
      const response = runsOperation().responses?.[status] as {
        content?: Record<string, unknown>;
      };

      expect(response.content?.["application/problem+json"]).toBeDefined();
    },
  );

  it("documents the optional limit parameter, from 1 to 100 and 50 by default", () => {
    expect(runsOperation().parameters).toEqual([
      expect.objectContaining({
        name: "limit",
        in: "query",
        required: false,
        schema: { type: "integer", minimum: 1, maximum: 100, default: 50 },
      }),
    ]);
  });

  it("documents the average and the exact fields of a run in the 200 response", () => {
    const success = runsOperation().responses?.["200"] as {
      content: Record<
        string,
        {
          schema: {
            properties: {
              runs: { items: { properties: Record<string, unknown> } };
            };
          };
        }
      >;
    };

    const schema = success.content["application/json"]?.schema;

    expect(Object.keys(schema?.properties ?? {})).toEqual([
      "averageCostPerDocumentMicrocents",
      "runs",
    ]);
    expect(
      Object.keys(schema?.properties.runs.items.properties ?? {}).sort(),
    ).toEqual([
      "documentSha256",
      "documentType",
      "durationMs",
      "estimatedCostMicrocents",
      "id",
      "inputTokens",
      "outputTokens",
      "result",
      "startedAt",
      "steps",
      "toolsCalled",
      "toolsRefused",
    ]);
  });

  it("is in the committed openapi.json, with every documented status", () => {
    const committed = JSON.parse(
      readFileSync(new URL("../../../openapi.json", import.meta.url), "utf8"),
    ) as {
      paths: Record<string, { get?: { responses: Record<string, unknown> } }>;
    };

    const operation = committed.paths["/api/v1/triage/runs"]?.get;

    expect(Object.keys(operation?.responses ?? {}).sort()).toEqual([
      "200",
      "400",
      "401",
      "403",
    ]);
  });
});
