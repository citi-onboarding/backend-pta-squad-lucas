import request from "supertest";
import { describe, expect, it, vi } from "vitest";

import { createTestEnvironment } from "../../tests/support/test-environment.js";
import { createSessionToken } from "../modules/authentication/session-token.js";
import type { Database } from "../shared/database/create-database.js";
import type { Role } from "../shared/database/generated/enums.js";
import { createLogger } from "../shared/logging/logger.js";
import { createApp } from "./create-app.js";
import { createDefaultErpSyncService } from "./erp-sync-runtime.js";

const listPath = "/api/v1/churn-risk";
const contactPath = `${listPath}/C0001/contacted`;
const environment = createTestEnvironment();

function appFor(role: Role) {
  const database = {
    $queryRaw: vi.fn().mockResolvedValue([
      {
        id: "user-1",
        name: "Test User",
        email: "user@example.test",
        role,
        erpSellerName: null,
      },
    ]),
    churnRisk: { findMany: vi.fn().mockResolvedValue([]) },
    customer: { findMany: vi.fn().mockResolvedValue([]) },
  } as unknown as Database;
  return createApp({
    database,
    environment,
    erpSyncService: createDefaultErpSyncService({
      database,
      environment,
      logger: createLogger(environment),
    }),
  });
}

describe("churn risk access and HTTP contract", () => {
  it.each([
    ["get", listPath],
    ["post", contactPath],
    ["delete", contactPath],
  ] as const)(
    "authenticates %s %s and refuses administrators",
    async (method, path) => {
      const app = appFor("ADMIN");
      const anonymous = await request(app)[method](path);
      expect(anonymous.status).toBe(401);
      expect(anonymous.headers["www-authenticate"]).toMatch(/^Bearer/);
      expect(anonymous.headers["content-type"]).toMatch(
        /application\/problem\+json/,
      );

      const adminRequest = request(app)[method](path);
      const admin = await adminRequest.set(
        "Authorization",
        `Bearer ${createSessionToken()}`,
      );
      expect(admin.status).toBe(403);
      expect(admin.headers["content-type"]).toMatch(
        /application\/problem\+json/,
      );
    },
  );

  it.each([{ sellerId: "" }, { segment: " " }, { unknown: "value" }])(
    "rejects invalid risk filters %j",
    async (query) => {
      const result = await request(appFor("MANAGER"))
        .get(listPath)
        .query(query)
        .set("Authorization", `Bearer ${createSessionToken()}`);
      expect(result.status).toBe(400);
      expect(result.headers["content-type"]).toMatch(
        /application\/problem\+json/,
      );
    },
  );

  it("validates the risk detail customer ID", async () => {
    const result = await request(appFor("MANAGER"))
      .get(`${listPath}/invalid`)
      .set("Authorization", `Bearer ${createSessionToken()}`);
    expect(result.status).toBe(400);
  });

  it("publishes the risk list, detail and contact operations in OpenAPI", async () => {
    const response = await request(appFor("MANAGER")).get("/openapi.json");
    expect(response.status).toBe(200);
    const { paths } = response.body;
    expect(paths[`${listPath}/{customerId}`]).toMatchObject({
      get: { responses: { 200: expect.any(Object), 404: expect.any(Object) } },
    });
    const published = {
      [listPath]: paths[listPath],
      [`${listPath}/{customerCode}/contacted`]:
        paths[`${listPath}/{customerCode}/contacted`],
    };
    expect(published).toMatchObject({
      [listPath]: {
        get: {
          responses: { 200: expect.any(Object), 400: expect.any(Object) },
        },
      },
      [`${listPath}/{customerCode}/contacted`]: {
        post: {
          responses: { 200: expect.any(Object), 404: expect.any(Object) },
        },
        delete: {
          responses: { 204: expect.any(Object), 404: expect.any(Object) },
        },
      },
    });
  });
});
