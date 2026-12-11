import type { Stream } from "node:stream";

import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";

import { sendSpreadsheet } from "./spreadsheet-response.js";

// Change s3-12-csv-export, second version: the HTTP answer of an export.
function appSending(fileName: string, content: Buffer) {
  const app = express();
  app.get("/file", (_request, response) => {
    sendSpreadsheet(response, fileName, content);
  });
  return app;
}

function rawBody(
  response: Stream,
  callback: (error: Error | null, body: Buffer) => void,
) {
  const chunks: Buffer[] = [];
  response.on("data", (chunk: Buffer) => chunks.push(chunk));
  response.on("end", () => {
    callback(null, Buffer.concat(chunks));
  });
}

describe("sendSpreadsheet", () => {
  it("answers the workbook as an attachment that is not cached", async () => {
    const bytes = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0xff]);

    const response = await request(
      appSending("clientes-2026-12-09.xlsx", bytes),
    )
      .get("/file")
      .buffer(true)
      .parse(rawBody);

    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toBe(
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    expect(response.headers["content-disposition"]).toBe(
      'attachment; filename="clientes-2026-12-09.xlsx"',
    );
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body).toEqual(bytes);
  });
});
