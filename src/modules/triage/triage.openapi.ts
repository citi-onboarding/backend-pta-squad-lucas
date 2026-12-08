import { openApiRegistry } from "../../shared/http/openapi.js";
import { problemContent } from "../../shared/http/problem-openapi.js";
import {
  agentRunHistorySchema,
  agentRunsQuerySchema,
  triageResultSchema,
  triageUploadBodySchema,
} from "./triage.schemas.js";

// The security schemes are registered by the owner of authentication; only
// their names are referenced here.
const sessionSecurity = [{ bearerAuth: [] }, { cookieAuth: [] }];

openApiRegistry.registerPath({
  method: "post",
  path: "/api/v1/triage",
  tags: ["Document triage"],
  summary:
    "Classify an uploaded PDF and propose its customer (sellers and managers only)",
  description:
    "Reads one PDF and answers its classification with a reason, the customer outcome decided by rules, the notes found in the document, and the steps taken. Nothing read from the document is saved.",
  security: sessionSecurity,
  request: {
    body: {
      required: true,
      content: { "multipart/form-data": { schema: triageUploadBodySchema } },
    },
  },
  responses: {
    200: {
      description: "Triage result",
      content: { "application/json": { schema: triageResultSchema } },
    },
    400: {
      description: "Exactly one file is required in the field file",
      content: problemContent,
    },
    401: {
      description: "Session credentials are required",
      content: problemContent,
    },
    403: {
      description: "Seller or manager role is required",
      content: problemContent,
    },
    413: {
      description: "The file is larger than 10 MiB",
      content: problemContent,
    },
    422: {
      description: "The file is not a readable PDF; it is recorded as not read",
      content: problemContent,
    },
    502: {
      description: "The triage could not be completed; try again",
      content: problemContent,
    },
    503: {
      description: "Triage is not available in this environment",
      content: problemContent,
    },
    504: {
      description: "The triage exceeded the 60 second limit",
      content: problemContent,
    },
  },
});

openApiRegistry.registerPath({
  method: "get",
  path: "/api/v1/triage/runs",
  tags: ["Document triage"],
  summary:
    "List the latest agent runs and the average cost per document (administrators only)",
  description:
    "Answers the most recent runs of the triage agent, newest first, and the average estimated cost over every recorded run that has a cost, not only the runs listed. Costs are in millionths of a cent. Nothing read from a document is kept in a run.",
  security: sessionSecurity,
  request: { query: agentRunsQuerySchema },
  responses: {
    200: {
      description: "Average cost per document and the runs, newest first",
      content: { "application/json": { schema: agentRunHistorySchema } },
    },
    400: { description: "Invalid limit", content: problemContent },
    401: {
      description: "Administrator credentials are required",
      content: problemContent,
    },
    403: {
      description: "Administrator role is required",
      content: problemContent,
    },
  },
});
