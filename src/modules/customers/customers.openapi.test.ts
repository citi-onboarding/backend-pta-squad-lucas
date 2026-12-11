import { describe, expect, it } from "vitest";

import { createOpenApiDocument } from "../../shared/http/openapi.js";
// The router brings the module's OpenAPI registration with it.
import "./customers.router.js";

const SUMMARY_FIELDS = [
  "id",
  "erpId",
  "name",
  "cnpj",
  "city",
  "state",
  "segment",
  "status",
  "seller",
];
const CARD_FIELDS = [
  ...SUMMARY_FIELDS,
  "erpSellerName",
  "credit",
  "overdueReceivables",
  "newOrder",
  "risk",
  "erpRefreshedAt",
];

interface SchemaNode {
  properties?: Record<string, SchemaNode>;
  items?: SchemaNode;
  enum?: unknown[];
  type?: unknown;
}

function componentSchema(name: string) {
  return createOpenApiDocument().components?.schemas?.[name] as SchemaNode;
}

function responseSchema(path: string, method: "get" | "post" = "get") {
  const response = createOpenApiDocument().paths?.[path]?.[method]?.responses?.[
    "200"
  ] as {
    content: { "application/json": { schema: SchemaNode } };
  };
  return response.content["application/json"].schema;
}

function fieldsOf(schema: SchemaNode | undefined) {
  return Object.keys(schema?.properties ?? {});
}

function expectCardFields(card: SchemaNode) {
  expect(fieldsOf(card)).toEqual(CARD_FIELDS);
  expect(fieldsOf(card.properties?.seller)).toEqual(["id", "name"]);
  expect(fieldsOf(card.properties?.credit)).toEqual([
    "limitCents",
    "openCents",
    "overdueCents",
    "availableCents",
  ]);
  expect(fieldsOf(card.properties?.overdueReceivables?.items)).toEqual([
    "erpId",
    "installment",
    "amountCents",
    "dueDate",
    "daysOverdue",
  ]);
  expect(fieldsOf(card.properties?.newOrder)).toEqual(["allowed", "reason"]);
  expect(card.properties?.newOrder?.properties?.reason?.enum).toEqual([
    "customer-not-active",
    "role-cannot-order",
    null,
  ]);
  expect(card.properties?.risk).toMatchObject({
    type: ["object", "null"],
    required: ["band", "mainReason", "calculatedAt"],
    properties: {
      band: { enum: ["HIGH", "MEDIUM", "LOW"] },
      mainReason: { type: "string" },
      calculatedAt: { type: "string", format: "date-time" },
    },
  });
  expect(card.properties?.erpRefreshedAt).toMatchObject({
    type: ["string", "null"],
    format: "date-time",
  });
}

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
    const summary = componentSchema("CustomerSummary");
    expect(fieldsOf(summary)).toEqual(SUMMARY_FIELDS);
    expect(fieldsOf(summary.properties?.seller)).toEqual(["id", "name"]);
    const result = responseSchema("/api/v1/customers");
    expect(fieldsOf(result)).toEqual(["customers"]);
    expect(fieldsOf(result.properties?.customers?.items)).toEqual(
      SUMMARY_FIELDS,
    );
  });

  it("documents the prefix match of the customer code and the CNPJ", () => {
    const operation = searchOperation();
    const q = (
      operation?.parameters as { name: string; description?: string }[]
    ).find((parameter) => parameter.name === "q");

    expect(operation?.summary).toContain("start of the customer code or CNPJ");
    expect(q?.description).toContain("customer code starts with it");
    expect(q?.description).toContain("CNPJ digits start with its digits");
    expect(q?.description).toContain("(at least 1)");
  });

  it("documents the limit of the list and of a search", () => {
    const response = searchOperation()?.responses?.["200"] as {
      description: string;
    };

    expect(response.description).toContain("at most 100 for an empty q");
    expect(response.description).toContain("at most 20 for a search");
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

describe("customer card OpenAPI contract", () => {
  function cardOperation() {
    return createOpenApiDocument().paths?.["/api/v1/customers/{id}"]?.get;
  }

  it("documents GET /api/v1/customers/{id} with calculated or null risk", () => {
    const operation = cardOperation();

    expect(operation).toBeDefined();
    expect(operation?.parameters).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "id", in: "path" }),
      ]),
    );
    expectCardFields(componentSchema("CustomerCard"));
    expectCardFields(responseSchema("/api/v1/customers/{id}"));
  });

  it("documents the card responses, with Problem Details for each error", () => {
    const operation = cardOperation();
    const problem = {
      "application/problem+json": {
        schema: { $ref: "#/components/schemas/Problem" },
      },
    };

    expect(operation?.security).toEqual([
      { bearerAuth: [] },
      { cookieAuth: [] },
    ]);
    expect(operation?.responses?.["200"]).toBeDefined();
    expect(operation?.responses).toMatchObject({
      400: { content: problem },
      401: { content: problem },
      403: { content: problem },
      404: { content: problem },
    });
  });
});

// Change s3-09-customer-refresh.
describe("customer refresh OpenAPI contract", () => {
  function refreshOperation() {
    return createOpenApiDocument().paths?.["/api/v1/customers/{id}/refresh"]
      ?.post;
  }

  it("documents POST /api/v1/customers/{id}/refresh without a body, answering the card", () => {
    const operation = refreshOperation();

    expect(operation).toBeDefined();
    expect(operation?.requestBody).toBeUndefined();
    expect(operation?.parameters).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "id", in: "path" }),
      ]),
    );
    expectCardFields(responseSchema("/api/v1/customers/{id}/refresh", "post"));
  });

  it("documents the refresh errors as Problem Details, without 409", () => {
    const operation = refreshOperation();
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
      404: { content: problem },
      502: { content: problem },
      503: { content: problem },
    });
    expect(operation?.responses?.["409"]).toBeUndefined();
  });
});

describe("customer export OpenAPI contract", () => {
  function exportOperation() {
    return createOpenApiDocument().paths?.["/api/v1/customers/export"]?.get;
  }

  it("documents GET /api/v1/customers/export with q and an Excel attachment", () => {
    const operation = exportOperation();

    expect(operation).toBeDefined();
    expect(operation?.parameters).toEqual([
      expect.objectContaining({ name: "q", in: "query" }),
    ]);
    expect(operation?.responses?.["200"]).toMatchObject({
      content: {
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": {
          schema: { type: "string", format: "binary" },
        },
      },
      headers: {
        "Content-Disposition": expect.objectContaining({
          description: expect.stringContaining(".xlsx") as unknown,
          schema: { type: "string" },
        }) as unknown,
      },
    });
  });

  it("documents the row limit and the -incompleto file name", () => {
    expect(exportOperation()?.description).toContain("5000");
    expect(exportOperation()?.description).toContain("-incompleto");
  });

  it("documents 400, 401 and 403 Problem Details responses", () => {
    const operation = exportOperation();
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
