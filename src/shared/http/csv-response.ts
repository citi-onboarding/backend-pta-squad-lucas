import type { Response } from "express";

// The answer of a CSV export: a download that holds customer data, so it is
// never cached. The file name is built by the export, never taken from the
// request.
export function sendCsv(
  response: Response,
  fileName: string,
  content: string,
): void {
  response
    .status(200)
    .set({
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${fileName}"`,
      "Cache-Control": "no-store",
    })
    .send(content);
}
