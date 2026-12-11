import { describe, expect, it } from "vitest";

import { createOpenApiDocument } from "../../shared/http/openapi.js";
import "./orders.openapi.js";

interface Schema {
  $ref?: string;
  type?: string | string[];
  enum?: string[];
  required?: string[];
  properties?: Record<string, Schema>;
  items?: Schema;
}

interface Parameter {
  name: string;
  in: string;
  required?: boolean;
  schema?: Schema;
}

interface Operation {
  security?: unknown;
  parameters?: Parameter[];
  responses: Record<string, { content?: Record<string, { schema?: Schema }> }>;
}

describe("order tracking list OpenAPI contract", () => {
  const document = createOpenApiDocument();
  const operation = () =>
    document.paths?.["/api/v1/orders/mine"]?.get as unknown as
      Operation | undefined;

  // Accepts an inline schema or a reference to a registered component.
  function resolve(schema: Schema | undefined): Schema | undefined {
    const name = schema?.$ref?.replace("#/components/schemas/", "");
    return name ? document.components?.schemas?.[name] : schema;
  }

  function listSchema() {
    return resolve(
      operation()?.responses["200"]?.content?.["application/json"]?.schema,
    );
  }

  it("documents the list with session security and its responses", () => {
    expect(operation()).toBeDefined();
    expect(operation()?.security).toEqual([
      { bearerAuth: [] },
      { cookieAuth: [] },
    ]);
    expect(Object.keys(operation()?.responses ?? {}).sort()).toEqual([
      "200",
      "400",
      "401",
      "403",
      "500",
    ]);
    for (const status of ["400", "401", "403"]) {
      expect(
        Object.keys(operation()?.responses[status]?.content ?? {}),
      ).toEqual(["application/problem+json"]);
    }
  });

  it("documents the optional customer, seller, status and cursor parameters", () => {
    const parameters = operation()?.parameters ?? [];

    expect(
      parameters.map((parameter) => [
        parameter.name,
        parameter.in,
        parameter.required ?? false,
      ]),
    ).toEqual([
      ["customerId", "query", false],
      ["sellerId", "query", false],
      ["status", "query", false],
      ["cursor", "query", false],
    ]);
    const statusParam = parameters.find(
      (parameter) => parameter.name === "status",
    );
    expect(statusParam?.schema?.enum).toEqual([
      "DRAFT",
      "SENDING",
      "SEND_ERROR",
      "SENT_TO_ERP",
      "CREDIT_BLOCKED",
      "AWAITING_FINANCE",
      "APPROVED",
      "REJECTED",
    ]);
  });

  it("documents the fields of a listed order and the next cursor", () => {
    const list = listSchema();
    const order = resolve(list?.properties?.orders?.items);
    const customer = resolve(order?.properties?.customer);

    expect([...(list?.required ?? [])].sort()).toEqual([
      "nextCursor",
      "orders",
    ]);
    expect(list?.properties?.nextCursor?.type).toEqual(["string", "null"]);
    expect([...(order?.required ?? [])].sort()).toEqual([
      "createdAt",
      "customer",
      "erpOrderNumber",
      "id",
      "seller",
      "status",
      "totalCents",
    ]);
    expect(order?.properties?.erpOrderNumber?.type).toEqual([
      "integer",
      "null",
    ]);
    expect([...(customer?.required ?? [])].sort()).toEqual([
      "erpId",
      "id",
      "name",
    ]);
  });
});

describe("order tracking detail OpenAPI contract", () => {
  const document = createOpenApiDocument();
  const operation = () =>
    document.paths?.["/api/v1/orders/mine/{id}"]?.get as unknown as
      Operation | undefined;

  // Accepts an inline schema or a reference to a registered component.
  function component(schema: Schema | undefined): Schema | undefined {
    const name = schema?.$ref?.replace("#/components/schemas/", "");
    return name ? document.components?.schemas?.[name] : schema;
  }

  const detail = () =>
    component(
      operation()?.responses["200"]?.content?.["application/json"]?.schema,
    );
  const required = (schema: Schema | undefined) =>
    [...(schema?.required ?? [])].sort();

  it("documents the detail with its ID, session security and responses", () => {
    expect(operation()).toBeDefined();
    expect(operation()?.security).toEqual([
      { bearerAuth: [] },
      { cookieAuth: [] },
    ]);
    expect(operation()?.parameters).toMatchObject([
      { name: "id", in: "path", required: true },
    ]);
    expect(Object.keys(operation()?.responses ?? {}).sort()).toEqual([
      "200",
      "400",
      "401",
      "403",
      "404",
      "500",
    ]);
    for (const status of ["400", "401", "403", "404"]) {
      expect(
        Object.keys(operation()?.responses[status]?.content ?? {}),
      ).toEqual(["application/problem+json"]);
    }
  });

  it("documents the order and item fields of the detail", () => {
    const order = detail();
    const item = component(order?.properties?.items?.items);

    expect(required(order)).toEqual([
      "createdAt",
      "customer",
      "erpOrderNumber",
      "erpTotalCents",
      "history",
      "id",
      "items",
      "justification",
      "rejectionReason",
      "reviewedTotalCents",
      "seller",
      "status",
      "totalCents",
      "updatedAt",
    ]);
    expect(order?.properties?.erpTotalCents?.type).toEqual(["integer", "null"]);
    expect(order?.properties?.erpOrderNumber?.type).toEqual([
      "integer",
      "null",
    ]);
    expect(order?.properties?.justification?.type).toEqual(["string", "null"]);
    expect(order?.properties?.rejectionReason?.type).toEqual([
      "string",
      "null",
    ]);
    expect(required(item)).toEqual([
      "id",
      "product",
      "productId",
      "quantity",
      "subtotalCents",
      "unitPriceCents",
    ]);
  });

  it("documents the history entries with a required actor", () => {
    const entry = component(detail()?.properties?.history?.items);
    const actor = component(entry?.properties?.actor);

    expect(required(entry)).toEqual([
      "actor",
      "nextStatus",
      "occurredAt",
      "previousStatus",
      "reason",
    ]);
    expect(entry?.properties?.previousStatus?.type).toEqual(["string", "null"]);
    expect(entry?.properties?.reason?.type).toEqual(["string", "null"]);
    expect(actor?.type).toBe("object");
    expect(required(actor)).toEqual(["id", "name"]);
  });

  it("names the detail and history components", () => {
    expect(Object.keys(document.components?.schemas ?? {})).toEqual(
      expect.arrayContaining(["TrackedOrder", "OrderHistoryEntry"]),
    );
  });
});

describe("order export OpenAPI contract", () => {
  const document = createOpenApiDocument();
  const operation = () =>
    document.paths?.["/api/v1/orders/mine/export"]?.get as unknown as
      | (Operation & {
          description?: string;
          responses: Record<string, { headers?: Record<string, unknown> }>;
        })
      | undefined;

  it("documents the export with the list filters and without a cursor", () => {
    expect(operation()).toBeDefined();
    expect(
      (operation()?.parameters ?? []).map((parameter) => parameter.name).sort(),
    ).toEqual(["customerId", "sellerId", "status"]);
  });

  it("documents an Excel attachment with the row limit", () => {
    expect(operation()?.responses["200"]).toMatchObject({
      content: {
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": {
          schema: { type: "string", format: "binary" },
        },
      },
    });
    expect(operation()?.responses["200"]?.content).not.toHaveProperty(
      "text/csv",
    );
    expect(operation()?.responses["200"]?.headers).toHaveProperty(
      "Content-Disposition",
    );
    expect(operation()?.description).toContain("5000");
    expect(operation()?.description).toContain("-incompleto");
  });

  it("documents session security and Problem Details errors", () => {
    expect(operation()?.security).toEqual([
      { bearerAuth: [] },
      { cookieAuth: [] },
    ]);
    for (const status of ["400", "401", "403"]) {
      expect(
        operation()?.responses[status]?.content?.["application/problem+json"],
      ).toBeDefined();
    }
  });
});
