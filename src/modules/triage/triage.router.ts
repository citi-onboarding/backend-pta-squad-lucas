import { Router } from "express";
import type { RequestHandler, Router as ExpressRouter } from "express";
import multer from "multer";

import { HttpProblem } from "../../shared/http/problem.js";
import { getRequestIdentity } from "../../shared/http/request-identity.js";
import { MAX_UPLOAD_BYTES, uploadedFileSchema } from "./triage.schemas.js";
import type { TriageService } from "./triage.service.js";
import "./triage.openapi.js";

export interface TriageRouterOptions {
  service: TriageService;
  accessGuard: RequestHandler;
}

const BAD_UPLOAD = "Envie exatamente um arquivo PDF no campo file.";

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
              "O arquivo excede o limite de 10 MiB.",
            )
          : new HttpProblem(400, "Bad Request", BAD_UPLOAD),
      );
      return;
    }
    // A malformed multipart body: nothing the parser says is passed on.
    next(new HttpProblem(400, "Bad Request", BAD_UPLOAD));
  });
};

export function createTriageRouter(
  options: TriageRouterOptions,
): ExpressRouter {
  const { service, accessGuard } = options;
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

  return router;
}
