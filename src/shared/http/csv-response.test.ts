import type { Stream } from "node:stream";

import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";

import { sendCsv } from "./csv-response.js";

// Change s3-12-csv-export: the HTTP answer of a CSV export.
function appSending(fileName: string, content: string) {
  const app = express();
  app.get("/file", (_request, response) => {
    sendCsv(response, fileName, content);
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

describe("sendCsv", () => {
  it("answers the CSV as a UTF-8 attachment that is not cached", async () => {
    const response = await request(
      appSending("clientes-2026-12-09.csv", "﻿Código\r\n"),
    )
      .get("/file")
      .buffer(true)
      .parse(rawBody);

    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toBe("text/csv; charset=utf-8");
    expect(response.headers["content-disposition"]).toBe(
      'attachment; filename="clientes-2026-12-09.csv"',
    );
    expect(response.headers["cache-control"]).toBe("no-store");
    const body = response.body as Buffer;
    expect([...body.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(body.subarray(3).toString("utf8")).toBe("Código\r\n");
  });
});
