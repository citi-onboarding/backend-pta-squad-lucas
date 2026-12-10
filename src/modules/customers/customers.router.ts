import { Router } from "express";
import type { RequestHandler, Router as ExpressRouter } from "express";
import type { ZodType } from "zod";

import { HttpProblem } from "../../shared/http/problem.js";
import { getRequestIdentity } from "../../shared/http/request-identity.js";
import { sendSpreadsheet } from "../../shared/http/spreadsheet-response.js";
import { exportFileName } from "../../shared/spreadsheet/spreadsheet.js";
import {
  customerCardSchema,
  customerParamsSchema,
  customerSearchQuerySchema,
  customerSearchResultSchema,
} from "./customers.schemas.js";
import { customersSpreadsheet } from "./customers.export.js";
import type { CustomersService } from "./customers.service.js";
import "./customers.openapi.js";

export interface CustomersRouterOptions {
  service: CustomersService;
  accessGuard: RequestHandler;
}

// A response that breaks its own contract is a server bug: answer 500 and leak
// nothing.
function serialize<T>(schema: ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new HttpProblem(
      500,
      "Internal Server Error",
      "An unexpected error occurred.",
    );
  }
  return parsed.data;
}

export function createCustomersRouter(
  options: CustomersRouterOptions,
): ExpressRouter {
  const { service, accessGuard } = options;
  const router = Router();

  router.use(accessGuard);

  router.get("/", async (request, response) => {
    const { q } = customerSearchQuerySchema.parse(request.query);
    const customers = await service.search(getRequestIdentity(response), q);
    response.json(serialize(customerSearchResultSchema, { customers }));
  });

  // Before "/:id", which would read "export" as a customer ID.
  router.get("/export", async (request, response) => {
    const { q } = customerSearchQuerySchema.parse(request.query);
    const result = await service.exportList(getRequestIdentity(response), q);
    const { customers } = serialize(customerSearchResultSchema, {
      customers: result.customers,
    });
    sendSpreadsheet(
      response,
      exportFileName("clientes", result.generatedAt, result.truncated),
      await customersSpreadsheet(customers, {
        generatedAt: result.generatedAt,
        query: q,
        truncated: result.truncated,
      }),
    );
  });

  router.get("/:id", async (request, response) => {
    const { id } = customerParamsSchema.parse(request.params);
    const card = await service.readCard(getRequestIdentity(response), id);
    response.json(serialize(customerCardSchema, card));
  });

  return router;
}
