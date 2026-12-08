import "dotenv/config";

import { bootstrapAdmin } from "./app/bootstrap-admin.js";
import { env } from "./shared/config/env.js";
import { createDatabase } from "./shared/database/create-database.js";
import { createLogger } from "./shared/logging/logger.js";

// Runs before each deploy, after the migrations (see railway.json).
const database = createDatabase();
const logger = createLogger(env);

try {
  const result = await bootstrapAdmin(database, process.env);
  logger.info({ result }, "Administrator bootstrap finished");
} finally {
  await database.$disconnect();
}
