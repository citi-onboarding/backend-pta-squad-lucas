import express from "express";
import type { RequestHandler } from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";

import {
  HttpProblem,
  notFoundHandler,
  problemHandler,
} from "../../shared/http/problem.js";
import { createOverdueCustomersRouter } from "./overdue-customers.router.js";
import type {
  OverdueCustomersResponse,
  OverdueCustomersService,
} from "./overdue-customers.service.js";

function sampleResponse(): OverdueCustomersResponse {
  return {
    sellers: [{ id: "seller-rodrigo", name: "Rodrigo Albuquerque" }],
    items: [
      {
        customer: {
          id: "cust-sobral",
          code: "C0071",
          name: "Comercial Sobral S.A.",
        },
        seller: { id: "seller-rodrigo", name: "Rodrigo Albuquerque" },
        overdueCents: 1_439_982,
        maxDaysLate: 30,
        receivables: [
          {
            erpId: 901442,
            installment: "2/3",
            dueDate: "2026-10-20",
            daysLate: 30,
            amountCents: 1_107_022,
          },
        ],
      },
    ],
  };
}

const allowAccess: RequestHandler = (_request, _response, next) => {
  next();
};

const denyForbidden: RequestHandler = (_request, _response, next) => {
  next(
    new HttpProblem(
      403,
      "Forbidden",
      "Your role does not allow this operation.",
    ),
  );
};

function createTestApp(options: {
  guard?: RequestHandler;
  payload?: unknown;
  onList?: (filter: { sellerId?: string }) => void;
}) {
  const service: OverdueCustomersService = {
    list: vi.fn((filter) => {
      options.onList?.(filter);
      return Promise.resolve(
        (options.payload ?? sampleResponse()) as OverdueCustomersResponse,
      );
    }),
  };

  const app = express();
  app.use(
    "/api/v1/overdue-customers",
    createOverdueCustomersRouter({
      accessGuard: options.guard ?? allowAccess,
      service,
    }),
  );
  app.use(notFoundHandler);
  app.use(problemHandler);
  return { app, service };
}

describe("GET /api/v1/overdue-customers router", () => {
  it("answers 200 with payload and forwards optional sellerId", async () => {
    let receivedFilter: { sellerId?: string } | undefined;
    const { app } = createTestApp({
      onList: (filter) => {
        receivedFilter = filter;
      },
    });

    const response = await request(app).get(
      "/api/v1/overdue-customers?sellerId=seller-rodrigo",
    );

    expect(response.status).toBe(200);
    expect(response.body).toEqual(sampleResponse());
    expect(receivedFilter).toEqual({ sellerId: "seller-rodrigo" });
  });

  it("enforces the injected accessGuard before calling the service", async () => {
    const { app, service } = createTestApp({ guard: denyForbidden });

    const response = await request(app).get("/api/v1/overdue-customers");

    expect(response.status).toBe(403);
    expect(service.list).not.toHaveBeenCalled();
  });

  it("answers 400 when sellerId is blank", async () => {
    const { app } = createTestApp({});

    const response = await request(app).get(
      "/api/v1/overdue-customers?sellerId=%20%20",
    );

    expect(response.status).toBe(400);
  });

  it("answers 500 without leaking when serialized output violates schema", async () => {
    const { app } = createTestApp({
      payload: { sellers: [], items: [{ invalid: "SECRET_INTERNAL" }] },
    });

    const response = await request(app).get("/api/v1/overdue-customers");

    expect(response.status).toBe(500);
    expect(JSON.stringify(response.body)).not.toContain("SECRET_INTERNAL");
  });
});
