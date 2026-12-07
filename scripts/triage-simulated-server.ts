// Local API with a SIMULATED triage model. Never run in CI.
// Run with `pnpm triage:simulated-server <pdf-folder> <readings-folder>`.
//
// No secret is used: this entry never loads a `.env` file and never reads the
// provider or ERP keys. Export DATABASE_URL (and, if needed, SERVER_PORT,
// SERVER_HOST, CORS_ORIGINS, LOG_LEVEL) in the shell. The ERP settings are
// unused placeholders and the ERP synchronization is off.
import { readdir, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";

// Fixed before anything reads the environment, whatever the shell holds.
process.env.ERP_API_URL = "https://erp.invalid";
process.env.ERP_API_KEY = "unused-placeholder";
process.env.ERP_SYNC_ENABLED = "false";
delete process.env.ANTHROPIC_API_KEY;
delete process.env.ANTHROPIC_MODEL;

// Dynamic imports keep the lines above ahead of the `env` singleton.
const { createApp } = await import("../src/app/create-app.js");
const { env } = await import("../src/shared/config/env.js");
const { createDatabase } =
  await import("../src/shared/database/create-database.js");
const { createLogger } = await import("../src/shared/logging/logger.js");
const { createSimulatedModelClient, loadSimulatedReadings } =
  await import("./triage-simulated-model-lib.js");

import type { ErpSyncService } from "../src/modules/erp-sync/erp-sync.service.js";

async function readTextOrNull(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return null;
    }
    throw error;
  }
}

// The ERP synchronization is off: nothing here reaches the ERP.
const erpSyncOff: ErpSyncService = {
  startRun: () => Promise.resolve(null),
  getStatus: () => Promise.reject(new Error("ERP sync is off.")),
  listRuns: () => Promise.resolve([]),
  recoverInterruptedRuns: () => Promise.resolve(0),
  waitForIdle: () => Promise.resolve(),
};

try {
  const [pdfFolder, readingsFolder, ...extra] = process.argv.slice(2);
  if (pdfFolder === undefined || readingsFolder === undefined || extra.length) {
    throw new Error(
      "Usage: triage:simulated-server <pdf-folder> <readings-folder>",
    );
  }

  const names = (await readdir(pdfFolder))
    .filter((name) => /\.pdf$/i.test(name))
    .sort((a, b) => a.localeCompare(b));
  const pdfs = await Promise.all(
    names.map(async (name) => ({
      name,
      content: await readFile(join(pdfFolder, name)),
    })),
  );
  const readings = await loadSimulatedReadings({
    pdfs,
    readReading: (name) => readTextOrNull(join(readingsFolder, name)),
  });

  const logger = createLogger(env);
  const database = createDatabase(env.DATABASE_URL);
  const app = createApp({
    database,
    environment: env,
    erpSyncService: erpSyncOff,
    triageModel: createSimulatedModelClient(readings),
  });
  const server = createServer(app);
  server.listen(env.SERVER_PORT, env.SERVER_HOST, () => {
    logger.info(
      { port: env.SERVER_PORT, simulatedReadings: readings.length },
      "Simulated triage server listening",
    );
  });

  const shutdown = () => {
    server.close(() => {
      void database.$disconnect().then(() => process.exit(0));
    });
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
} catch (error) {
  console.error(error instanceof Error ? error.message : "Startup failed.");
  process.exitCode = 1;
}
