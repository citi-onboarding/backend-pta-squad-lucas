import type { Response } from "express";

import { XLSX_CONTENT_TYPE } from "../spreadsheet/spreadsheet.js";

// The answer of a list export: an Excel download that holds customer data, so
// it is never cached. The file name is built by the export, never taken from
// the request.
export function sendSpreadsheet(
  response: Response,
  fileName: string,
  content: Buffer,
): void {
  response
    .status(200)
    .set({
      "Content-Type": XLSX_CONTENT_TYPE,
      "Content-Disposition": `attachment; filename="${fileName}"`,
      "Cache-Control": "no-store",
    })
    .send(content);
}
