import { openApiRegistry } from "../../shared/http/openapi.js";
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
  responses: {
    200: {
      description: "Contracts ordered by notice deadline, then by number",
      content: { "application/json": { schema: contractListSchema } },
    },
  },
});
