import { Router } from "express";
import type { RequestHandler, Router as ExpressRouter } from "express";
import type { ZodType } from "zod";

import { HttpProblem } from "../../shared/http/problem.js";
import {
  weeklyRevenueQuerySchema,
  weeklyRevenueResponseSchema,
} from "./dashboard.schemas.js";
import type { DashboardService } from "./dashboard.service.js";
import "./dashboard.openapi.js";

export interface DashboardRouterOptions {
  service: DashboardService;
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

export function createDashboardRouter(
  options: DashboardRouterOptions,
): ExpressRouter {
  const { service, accessGuard } = options;
  const router = Router();

  router.use(accessGuard);

  router.get("/weekly-revenue", async (request, response) => {
    const query = weeklyRevenueQuerySchema.parse(request.query);
    const result = await service.getWeeklyRevenue(
      query.weekStart === undefined ? {} : { weekStart: query.weekStart },
    );
    response.json(serialize(weeklyRevenueResponseSchema, result));
  });

  return router;
}
