import { Router } from "express";
import type { RequestHandler, Router as ExpressRouter } from "express";
import type { ZodType } from "zod";

import { HttpProblem } from "../../shared/http/problem.js";
import {
  historicalLoadReportSchema,
  loadIssueDetailSchema,
  loadIssueParamsSchema,
} from "./historical-load.schemas.js";
import type { HistoricalLoadService } from "./historical-load.service.js";
import "./historical-load.openapi.js";

export interface HistoricalLoadRouterOptions {
  service: HistoricalLoadService;
  adminGuard: RequestHandler;
}

// A response that breaks its own contract is a server bug: answer 500 and leak
// nothing, instead of the 400 a ZodError would become.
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

export function createHistoricalLoadRouter(
  options: HistoricalLoadRouterOptions,
): ExpressRouter {
  const { service, adminGuard } = options;
  const router = Router();

  router.get("/report", adminGuard, async (_request, response) => {
    const report = await service.readReport();
    response.json(
      serialize(historicalLoadReportSchema, {
        run:
          report.run === null
            ? null
            : {
                runId: report.run.runId,
                recordedAt: report.run.recordedAt.toISOString(),
              },
        files: report.files,
      }),
    );
  });

  // The guard runs before the id is parsed, so a forbidden caller learns
  // nothing about the id.
  router.get("/issues/:id", adminGuard, async (request, response) => {
    const { id } = loadIssueParamsSchema.parse(request.params);
    const issue = await service.findIssue(id);
    if (issue === null) {
      throw new HttpProblem(404, "Not Found", "The load issue was not found.");
    }
    response.json(serialize(loadIssueDetailSchema, issue));
  });

  return router;
}
