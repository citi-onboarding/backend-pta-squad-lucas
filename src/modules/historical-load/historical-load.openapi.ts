import { openApiRegistry } from "../../shared/http/openapi.js";
import { problemContent } from "../../shared/http/problem-openapi.js";
import {
  historicalLoadReportSchema,
  loadIssueDetailSchema,
  loadIssueParamsSchema,
} from "./historical-load.schemas.js";

// The schemes are registered by the owner of authentication; only their names
// are referenced here.
const administratorSecurity = [{ bearerAuth: [] }, { cookieAuth: [] }];
const administratorErrors = {
  401: {
    description: "Administrator credentials are required",
    content: problemContent,
  },
  403: {
    description: "Administrator role is required",
    content: problemContent,
  },
};

openApiRegistry.register("HistoricalLoadReport", historicalLoadReportSchema);
openApiRegistry.register("LoadIssueDetail", loadIssueDetailSchema);

openApiRegistry.registerPath({
  method: "get",
  path: "/api/v1/historical-load/report",
  tags: ["Historical Load"],
  summary:
    "Read what the latest historical load run did per source file (administrators only)",
  security: administratorSecurity,
  responses: {
    200: {
      description:
        "The latest run with the counts, corrections by type and grouped issues of each source file; an empty run and no files when no run was recorded",
      content: { "application/json": { schema: historicalLoadReportSchema } },
    },
    ...administratorErrors,
  },
});

openApiRegistry.registerPath({
  method: "get",
  path: "/api/v1/historical-load/issues/{id}",
  tags: ["Historical Load"],
  summary:
    "Read one historical load issue with its original row (administrators only)",
  security: administratorSecurity,
  request: { params: loadIssueParamsSchema },
  responses: {
    200: {
      description:
        "The issue with its outcome and original row; both are empty for issues recorded before they were kept",
      content: { "application/json": { schema: loadIssueDetailSchema } },
    },
    400: { description: "Invalid issue ID", content: problemContent },
    ...administratorErrors,
    404: { description: "The issue does not exist", content: problemContent },
  },
});
