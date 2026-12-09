import { Router } from "express";
import type { RequestHandler, Router as ExpressRouter } from "express";
import type { ZodType } from "zod";

import { HttpProblem } from "../../shared/http/problem.js";
import { validate } from "../../shared/http/validate.js";
import {
  contractListItemSchema,
  contractListSchema,
  createContractBodySchema,
} from "./contracts.schemas.js";
import type { ContractsService, NewContract } from "./contracts.service.js";
import "./contracts.openapi.js";

export interface ContractsRouterOptions {
  service: ContractsService;
  managerGuard: RequestHandler;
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

export function createContractsRouter(
  options: ContractsRouterOptions,
): ExpressRouter {
  const { service, managerGuard } = options;
  const router = Router();

  router.use(managerGuard);

  router.get("/", async (_request, response) => {
    response.json(serialize(contractListSchema, await service.list()));
  });

  // The manager's explicit Save (RN-10). The guard above runs first.
  router.post(
    "/",
    validate({ body: createContractBodySchema }),
    async (request, response) => {
      const created = await service.create(request.body as NewContract);
      response.status(201).json(serialize(contractListItemSchema, created));
    },
  );

  return router;
}
