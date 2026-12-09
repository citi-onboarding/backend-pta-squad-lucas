import { openApiRegistry } from "../../shared/http/openapi.js";
import { problemContent } from "../../shared/http/problem-openapi.js";
import {
  contractListItemSchema,
  contractListSchema,
  createContractBodySchema,
} from "./contracts.schemas.js";

const contractListItemComponent = openApiRegistry.register(
  "ContractListItem",
  contractListItemSchema,
);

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

openApiRegistry.registerPath({
  method: "post",
  path: "/api/v1/contracts",
  tags: ["Contracts"],
  summary:
    "Register a supply contract, usually after reviewing a triage proposal (managers only)",
  description:
    "The manager's explicit save. Calendar days are YYYY-MM-DD. Answers the stored contract as a list entry, with its notice deadline and status.",
  security: [{ bearerAuth: [] }, { cookieAuth: [] }],
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: createContractBodySchema } },
    },
  },
  responses: {
    201: {
      description: "The stored contract as a list entry",
      content: { "application/json": { schema: contractListItemComponent } },
    },
    400: { description: "Invalid request", content: problemContent },
    401: {
      description: "Manager credentials are required",
      content: problemContent,
    },
    403: { description: "Manager role is required", content: problemContent },
    404: { description: "Customer not found", content: problemContent },
    409: {
      description: "A contract with this number already exists",
      content: problemContent,
    },
  },
});
