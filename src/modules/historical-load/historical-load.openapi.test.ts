import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { createOpenApiDocument } from "../../shared/http/openapi.js";
import "./historical-load.openapi.js";

const REPORT = "/api/v1/historical-load/report";
const ISSUE = "/api/v1/historical-load/issues/{id}";

function operation(path: string) {
  const found = createOpenApiDocument().paths?.[path]?.get;
  if (found === undefined) {
    throw new Error(`GET ${path} is not documented.`);
  }
  return found;
}

function responseOf(path: string, status: string): unknown {
  return operation(path).responses?.[status];
}

const routes = [
  [REPORT, ["200", "401", "403"]],
  [ISSUE, ["200", "400", "401", "403", "404"]],
] as const;

describe.each(routes)("%s OpenAPI contract", (path, statuses) => {
  it("OpenAPI describes the report routes: lists exactly the stated statuses", () => {
    expect(Object.keys(operation(path).responses ?? {}).sort()).toEqual([
      ...statuses,
    ]);
  });

  it("documents the operation with bearer or cookie credentials", () => {
    expect(operation(path).security).toEqual([
      { bearerAuth: [] },
      { cookieAuth: [] },
    ]);
  });

  it("ends the summary with (administrators only)", () => {
    expect(operation(path).summary).toMatch(/\(administrators only\)$/);
  });

  it.each([
    ["401", "Administrator credentials are required"],
    ["403", "Administrator role is required"],
  ])("describes the %s response as '%s'", (status, description) => {
    expect(responseOf(path, status)).toMatchObject({ description });
  });

  it("documents every error response as Problem Details", () => {
    for (const status of statuses.filter((item) => item !== "200")) {
      const response = responseOf(path, status) as {
        content?: Record<string, unknown>;
      };

      expect(response.content?.["application/problem+json"]).toBeDefined();
    }
  });

  it("is in the committed openapi.json with every documented status", () => {
    const committed = JSON.parse(
      readFileSync(new URL("../../../openapi.json", import.meta.url), "utf8"),
    ) as {
      paths: Record<string, { get?: { responses: Record<string, unknown> } }>;
    };

    expect(
      Object.keys(committed.paths[path]?.get?.responses ?? {}).sort(),
    ).toEqual([...statuses]);
  });
});

interface SchemaNode {
  $ref?: string;
  type?: string | string[];
  nullable?: boolean;
  enum?: unknown[];
  properties?: Record<string, SchemaNode>;
  items?: SchemaNode;
  additionalProperties?: SchemaNode | boolean;
  anyOf?: SchemaNode[];
  oneOf?: SchemaNode[];
  allOf?: SchemaNode[];
}

// Follows a component reference, so the test does not depend on whether a
// schema is registered by name or inline.
function resolve(node: SchemaNode | undefined): SchemaNode {
  if (node?.$ref === undefined) {
    return node ?? {};
  }
  const name = node.$ref.replace("#/components/schemas/", "");
  const schemas = createOpenApiDocument().components?.schemas as
    Record<string, SchemaNode> | undefined;
  return resolve(schemas?.[name]);
}

function branches(node: SchemaNode | undefined): SchemaNode[] {
  const resolved = resolve(node);
  const union = [
    ...(resolved.anyOf ?? []),
    ...(resolved.oneOf ?? []),
    ...(resolved.allOf ?? []),
  ];
  return union.length === 0 ? [resolved] : union.flatMap(branches);
}

// The object part of a schema, also when the schema is a nullable union.
function objectOf(node: SchemaNode | undefined): SchemaNode {
  return branches(node).find((item) => item.properties !== undefined) ?? {};
}

function keysOf(node: SchemaNode | undefined): string[] {
  return Object.keys(objectOf(node).properties ?? {}).sort();
}

function acceptsNull(node: SchemaNode | undefined): boolean {
  return branches(node).some(
    (item) =>
      item.nullable === true ||
      item.type === "null" ||
      (Array.isArray(item.type) && item.type.includes("null")),
  );
}

// zod-to-openapi lists null among the enum values of a nullable enum; the
// nullability is checked by acceptsNull, so it is left out here.
function enumOf(node: SchemaNode | undefined): unknown[] {
  return branches(node)
    .flatMap((item) => item.enum ?? [])
    .filter((value) => value !== null);
}

// The schema of the values of a map, also when the map is a nullable union.
function valuesOf(node: SchemaNode | undefined): SchemaNode | undefined {
  const values = branches(node).find(
    (item) => typeof item.additionalProperties === "object",
  )?.additionalProperties;
  return typeof values === "object" ? values : undefined;
}

function acceptsString(node: SchemaNode | undefined): boolean {
  return branches(node).some(
    (item) =>
      item.type === "string" ||
      (Array.isArray(item.type) && item.type.includes("string")),
  );
}

function successSchema(path: string): SchemaNode {
  const success = responseOf(path, "200") as {
    content?: Record<string, { schema?: SchemaNode }>;
  };
  return resolve(success.content?.["application/json"]?.schema);
}

function propertyOf(node: SchemaNode, name: string): SchemaNode | undefined {
  return objectOf(node).properties?.[name];
}

function itemsOf(node: SchemaNode | undefined): SchemaNode {
  return objectOf(resolve(node).items);
}

const OUTCOMES = ["DISCARDED", "ERP_PREVAILED", "PENDING"];

describe("the load report response", () => {
  const report = () => successSchema(REPORT);
  const file = () => itemsOf(propertyOf(report(), "files"));
  const group = () => itemsOf(propertyOf(file(), "issueGroups"));

  it("documents exactly the run and the files", () => {
    expect(keysOf(report())).toEqual(["files", "run"]);
    expect(keysOf(propertyOf(report(), "run"))).toEqual([
      "recordedAt",
      "runId",
    ]);
  });

  it("documents exactly the counts, corrections and issue groups of a file", () => {
    expect(keysOf(file())).toEqual([
      "correctedCount",
      "correctionsByType",
      "discardedCount",
      "issueGroups",
      "loadedCount",
      "pendingCount",
      "readCount",
      "sourceFile",
    ]);
    expect(keysOf(itemsOf(propertyOf(file(), "correctionsByType")))).toEqual([
      "correctionType",
      "count",
    ]);
  });

  it("documents exactly the fields of an issue group and of a listed issue", () => {
    expect(keysOf(group())).toEqual([
      "count",
      "issues",
      "outcome",
      "problemType",
    ]);
    expect(keysOf(itemsOf(propertyOf(group(), "issues")))).toEqual([
      "id",
      "key",
      "rowNumber",
    ]);
  });

  it("documents run, outcome and key as nullable", () => {
    expect(acceptsNull(propertyOf(report(), "run"))).toBe(true);
    expect(acceptsNull(propertyOf(group(), "outcome"))).toBe(true);
    expect(
      acceptsNull(propertyOf(itemsOf(propertyOf(group(), "issues")), "key")),
    ).toBe(true);
  });

  it("documents the three outcomes", () => {
    expect([...new Set(enumOf(propertyOf(group(), "outcome")))].sort()).toEqual(
      OUTCOMES,
    );
  });
});

describe("the load issue response", () => {
  const issue = () => successSchema(ISSUE);

  it("documents the id as a UUID path parameter", () => {
    expect(operation(ISSUE).parameters).toEqual([
      expect.objectContaining({
        name: "id",
        in: "path",
        required: true,
        schema: expect.objectContaining({ format: "uuid" }) as unknown,
      }),
    ]);
  });

  it("documents exactly the fields of the issue with its original row", () => {
    expect(keysOf(issue())).toEqual([
      "id",
      "key",
      "outcome",
      "problemType",
      "row",
      "rowNumber",
      "runId",
      "sourceFile",
    ]);
  });

  it("documents outcome, key and row as nullable", () => {
    for (const name of ["outcome", "key", "row"]) {
      expect(acceptsNull(propertyOf(issue(), name))).toBe(true);
    }
  });

  it("documents the three outcomes", () => {
    expect([...new Set(enumOf(propertyOf(issue(), "outcome")))].sort()).toEqual(
      OUTCOMES,
    );
  });

  it("documents the row as column names mapped to text or null", () => {
    const values = valuesOf(propertyOf(issue(), "row"));

    expect(values).toBeDefined();
    expect(acceptsString(values)).toBe(true);
    expect(acceptsNull(values)).toBe(true);
  });
});
