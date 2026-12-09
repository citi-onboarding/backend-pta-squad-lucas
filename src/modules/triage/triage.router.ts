import { Router } from "express";
import type { RequestHandler, Router as ExpressRouter } from "express";
import multer from "multer";
import type { ZodType } from "zod";

import { HttpProblem } from "../../shared/http/problem.js";
import { getRequestIdentity } from "../../shared/http/request-identity.js";
import type { StoredAgentRun } from "./triage.agent-runs.repository.js";
import type { AgentRunHistoryService } from "./triage.agent-runs.service.js";
import {
  agentRunHistorySchema,
  agentRunsQuerySchema,
  MAX_UPLOAD_BYTES,
  uploadedFileSchema,
} from "./triage.schemas.js";
import type { TriageService } from "./triage.service.js";
import "./triage.openapi.js";

export interface TriageRouterOptions {
  service: TriageService;
  accessGuard: RequestHandler;
  // The run history route exists only when this is given.
  history?: {
    adminGuard: RequestHandler;
    service: AgentRunHistoryService;
  };
}

const BAD_UPLOAD = "Send exactly one PDF file in the field file.";

// The file stays in memory and is never written to disk. The request carries
// exactly one part, the file: any text field or second part is refused, and
// the parser skips what it refuses instead of buffering it.
const uploadOneFile = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 0, parts: 1 },
}).single("file");

const readUpload: RequestHandler = (request, response, next) => {
  uploadOneFile(request, response, (error: unknown) => {
    if (error === undefined || error === null) {
      next();
      return;
    }
    if (error instanceof multer.MulterError) {
      next(
        error.code === "LIMIT_FILE_SIZE"
          ? new HttpProblem(
              413,
              "Content Too Large",
              "The file exceeds the 10 MiB limit.",
            )
          : new HttpProblem(400, "Bad Request", BAD_UPLOAD),
      );
      return;
    }
    // A malformed multipart body: nothing the parser says is passed on.
    next(new HttpProblem(400, "Bad Request", BAD_UPLOAD));
  });
};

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

function serializeRun(run: StoredAgentRun) {
  return { ...run, startedAt: run.startedAt.toISOString() };
}

export function createTriageRouter(
  options: TriageRouterOptions,
): ExpressRouter {
  const { service, accessGuard, history } = options;
  const router = Router();

  // The guard runs first: nobody is read, parsed, or recorded before it passes.
  router.post("/", accessGuard, readUpload, async (request, response) => {
    const file = uploadedFileSchema.safeParse(request.file);
    if (!file.success) {
      throw new HttpProblem(400, "Bad Request", BAD_UPLOAD);
    }
    const result = await service.triage(
      { content: file.data.buffer, declaredMimeType: file.data.mimetype },
      getRequestIdentity(response),
    );
    response.json(result);
  });

  if (history !== undefined) {
    // The guard runs before the query is read.
    router.get("/runs", history.adminGuard, async (request, response) => {
      const { limit } = agentRunsQuerySchema.parse(request.query);
      const { averageCostPerDocumentMicrocents, runs } =
        await history.service.read(limit);
      response.json(
        serialize(agentRunHistorySchema, {
          averageCostPerDocumentMicrocents,
          runs: runs.map(serializeRun),
        }),
      );
    });
  }

  return router;
}
