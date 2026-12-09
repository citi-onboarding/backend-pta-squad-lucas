import type { Stream } from "node:stream";

import type { Test } from "supertest";
import { expect } from "vitest";

// Reads an export answer as bytes, so the byte order mark is checked as sent.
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

export interface CsvDownload {
  status: number;
  headers: Record<string, string>;
  bytes: Buffer;
}

export async function download(test: Test): Promise<CsvDownload> {
  const response = await test.buffer(true).parse(rawBody);
  return {
    status: response.status,
    headers: response.headers,
    bytes: response.body as Buffer,
  };
}

// The rows of a CSV answer after its byte order mark, header first. The last
// CRLF ends the last row and leaves no empty row behind.
export function csvLines(file: CsvDownload): string[] {
  expect(file.status).toBe(200);
  expect(file.headers["content-type"]).toBe("text/csv; charset=utf-8");
  expect([...file.bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  const text = file.bytes.subarray(3).toString("utf8");
  expect(text.endsWith("\r\n")).toBe(true);
  return text.slice(0, -2).split("\r\n");
}

export function fileNameOf(file: CsvDownload): string | undefined {
  return /^attachment; filename="([^"]+)"$/.exec(
    file.headers["content-disposition"] ?? "",
  )?.[1];
}

// A refused export answers Problem Details and never a CSV.
export function expectProblem(file: CsvDownload, status: number): void {
  expect(file.status).toBe(status);
  expect(file.headers["content-type"]).toContain("application/problem+json");
  expect(file.headers["content-disposition"]).toBeUndefined();
  const body = JSON.parse(file.bytes.toString("utf8")) as Record<
    string,
    unknown
  >;
  expect(body).toMatchObject({ status });
  expect(JSON.stringify(body)).not.toMatch(/stack|at .+\.ts/);
}
