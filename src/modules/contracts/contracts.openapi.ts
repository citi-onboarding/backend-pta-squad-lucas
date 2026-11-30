import { openApiRegistry } from "../../shared/http/openapi.js";
import { problemContent } from "../../shared/http/problem-openapi.js";
import {
  contractListItemSchema,
  contractListSchema,
} from "./contracts.schemas.js";

openApiRegistry.register("ContractListItem", contractListItemSchema);

openApiRegistry.registerPath({
  method: "get",
  path: "/api/v1/contracts",
  tags: ["Contracts"],
  summary:
    "List the supply contracts with notice deadline and status, ordered by deadline",
  security: [{ bearerAuth: [] }, { cookieAuth: [] }],
  responses: {
    200: {
      description: "Contracts ordered by notice deadline, then by number",
      content: { "application/json": { schema: contractListSchema } },
    },
    401: {
      description: "Manager credentials are required",
      content: problemContent,
    },
    403: {
      description: "Manager role is required",
      content: problemContent,
    },
  },
});
