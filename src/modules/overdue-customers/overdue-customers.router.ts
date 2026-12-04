import { Router } from "express";
import type { RequestHandler, Router as ExpressRouter } from "express";
import type { ZodType } from "zod";

import { HttpProblem } from "../../shared/http/problem.js";
import {
  overdueCustomersQuerySchema,
  overdueCustomersResponseSchema,
} from "./overdue-customers.schemas.js";
import type { OverdueCustomersService } from "./overdue-customers.service.js";
import "./overdue-customers.openapi.js";

export interface OverdueCustomersRouterOptions {
  service: OverdueCustomersService;
  accessGuard: RequestHandler;
}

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

export function createOverdueCustomersRouter(
  options: OverdueCustomersRouterOptions,
): ExpressRouter {
  const { service, accessGuard } = options;
  const router = Router();

  router.use(accessGuard);

  router.get("/", async (request, response) => {
    const query = overdueCustomersQuerySchema.parse(request.query);
    const result = await service.list(
      query.sellerId === undefined ? {} : { sellerId: query.sellerId },
    );
    response.json(serialize(overdueCustomersResponseSchema, result));
  });

  return router;
}
