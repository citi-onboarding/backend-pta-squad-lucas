import { Router } from "express";
import type { RequestHandler, Router as ExpressRouter } from "express";
import type { ZodType } from "zod";

import { HttpProblem } from "../../shared/http/problem.js";
import { getRequestIdentity } from "../../shared/http/request-identity.js";
import {
  churnContactParamsSchema,
  churnContactSchema,
  churnRiskListSchema,
  churnRiskQuerySchema,
} from "./churn-risk.schemas.js";
import type { ChurnRiskService } from "./churn-risk.service.js";
import "./churn-risk.openapi.js";

function serialize<T>(schema: ZodType<T>, result: unknown) {
  const parsed = schema.safeParse(result);
  if (!parsed.success) {
    throw new HttpProblem(
      500,
      "Internal Server Error",
      "An unexpected error occurred.",
    );
  }
  return parsed.data;
}

export function createChurnRiskRouter({
  service,
  accessGuard,
}: {
  service: ChurnRiskService;
  accessGuard: RequestHandler;
}): ExpressRouter {
  const router = Router();
  router.use(accessGuard);
  router.get("/", async (request, response) => {
    const filters = churnRiskQuerySchema.parse(request.query);
    const result = await service.list(getRequestIdentity(response), filters);
    response.json(serialize(churnRiskListSchema, result));
  });
  router.post("/:customerCode/contacted", async (request, response) => {
    const { customerCode } = churnContactParamsSchema.parse(request.params);
    const contact = await service.record(
      getRequestIdentity(response),
      customerCode,
    );
    response.json(serialize(churnContactSchema, contact));
  });
  router.delete("/:customerCode/contacted", async (request, response) => {
    const { customerCode } = churnContactParamsSchema.parse(request.params);
    await service.undo(getRequestIdentity(response), customerCode);
    response.status(204).end();
  });
  return router;
}
