import { Router } from "express";
import type { RequestHandler, Router as ExpressRouter } from "express";
import type { ZodType } from "zod";

import { HttpProblem } from "../../shared/http/problem.js";
import {
  dashboardSummaryResponseSchema,
  monthlyRevenueDetailSchema,
  monthlyRevenueParamsSchema,
  monthlyRevenueResponseSchema,
  weeklyRevenueQuerySchema,
  weeklyRevenueResponseSchema,
} from "./dashboard.schemas.js";
import type { DashboardService } from "./dashboard.service.js";
import "./dashboard.openapi.js";

export interface DashboardRouterOptions {
  service: DashboardService;
  accessGuard: RequestHandler;
  managerGuard: RequestHandler;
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
  const { service, accessGuard, managerGuard } = options;
  const router = Router();

  router.get("/weekly-revenue", accessGuard, async (request, response) => {
    const query = weeklyRevenueQuerySchema.parse(request.query);
    const result = await service.getWeeklyRevenue(
      query.weekStart === undefined ? {} : { weekStart: query.weekStart },
    );
    response.json(serialize(weeklyRevenueResponseSchema, result));
  });

  router.get("/monthly-revenue", accessGuard, async (_request, response) => {
    response.json(
      serialize(
        monthlyRevenueResponseSchema,
        await service.getMonthlyRevenue(),
      ),
    );
  });

  router.get(
    "/monthly-revenue/:month",
    accessGuard,
    async (request, response) => {
      const { month } = monthlyRevenueParamsSchema.parse(request.params);
      response.json(
        serialize(
          monthlyRevenueDetailSchema,
          await service.getMonthlyRevenueDetail(month),
        ),
      );
    },
  );

  router.get("/summary", managerGuard, async (_request, response) => {
    const result = await service.getSummary();
    response.json(serialize(dashboardSummaryResponseSchema, result));
  });

  return router;
}
