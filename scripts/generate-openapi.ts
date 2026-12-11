import { writeFile } from "node:fs/promises";

import "../src/modules/authentication/authentication.openapi.js";

// <example-item-openapi>
import "../src/modules/example-items/example-item.openapi.js";
// </example-item-openapi>
import "../src/modules/churn-risk/churn-risk.openapi.js";
import "../src/modules/contracts/contracts.openapi.js";
import "../src/modules/customers/customers.openapi.js";
import "../src/modules/dashboard/dashboard.openapi.js";
import "../src/modules/erp-sync/erp-sync.openapi.js";
import "../src/modules/historical-load/historical-load.openapi.js";
import "../src/modules/orders/orders.openapi.js";
import "../src/modules/overdue-customers/overdue-customers.openapi.js";
import "../src/modules/triage/triage.openapi.js";
import "../src/modules/user-administration/user-administration.openapi.js";
import { createOpenApiDocument } from "../src/shared/http/openapi.js";

await writeFile(
  "openapi.json",
  `${JSON.stringify(createOpenApiDocument(), null, 2)}\n`,
  "utf8",
);
