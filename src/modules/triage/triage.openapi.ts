import { openApiRegistry } from "../../shared/http/openapi.js";
import { problemContent } from "../../shared/http/problem-openapi.js";
import {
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
    "Classify an uploaded PDF, propose its customer and, for an order, a draft order proposal (sellers and managers only)",
  description:
    "Reads one PDF and answers its classification with a reason, the customer outcome decided by rules, the notes found in the document, and the steps taken. For a contract it also answers `contractProposal`: the values copied as written, the dates and amounts computed by code, and warnings; a manager saves a contract with POST /api/v1/contracts. For a purchase order it also answers `orderProposal`: the lines as written, linked to the catalog by code with a review status, the proposed items with the ERP price, and the customer alerts. Each proposal is `null` for any other document. Nothing read from the document is saved and the ERP is not called.",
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
