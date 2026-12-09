// Manual check against a running API, with the real model provider. Never run
// in CI. Run with `pnpm triage:sample-report <folder> [--out <file.md>]` after
// setting TRIAGE_REPORT_EMAIL and TRIAGE_REPORT_PASSWORD (and, optionally,
// TRIAGE_REPORT_BASE_URL). The credentials are never printed.
import "dotenv/config";

import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import {
  parseArguments,
  readReportSettings,
  runSampleReport,
} from "./triage-sample-report-lib.js";

try {
  const { folder, out } = parseArguments(process.argv.slice(2));
  const settings = readReportSettings(process.env);

  const report = await runSampleReport({
    ...settings,
    folder: {
      list: () => readdir(folder),
      read: (name) => readFile(join(folder, name)),
    },
    fetch: (url, init) => fetch(url, init),
    now: Date.now,
  });

  if (out === null) {
    console.log(report);
  } else {
    await writeFile(out, report);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : "The report failed.");
  process.exitCode = 1;
}
