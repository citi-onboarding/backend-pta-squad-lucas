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

  it("documents the optional customer, status and cursor parameters", () => {
    const parameters = operation()?.parameters ?? [];

    expect(
      parameters.map((parameter) => [
        parameter.name,
        parameter.in,
        parameter.required ?? false,
      ]),
    ).toEqual([
      ["customerId", "query", false],
      ["status", "query", false],
      ["cursor", "query", false],
    ]);
    expect(parameters[1]?.schema?.enum).toEqual([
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
