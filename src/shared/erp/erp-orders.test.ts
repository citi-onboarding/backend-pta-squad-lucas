import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import { afterEach, describe, expect, it, vi } from "vitest";

import { erpProduct } from "../../../tests/support/fake-erp.js";
import { createFakeOrderErp } from "../../../tests/support/fake-order-erp.js";
import { createErpSendSessions } from "./erp-orders.js";
import type { ErpLogger } from "./erp-client.js";
import type { ErpSendSession } from "./erp-orders.js";
import { erpProductSchema } from "./erp-schemas.js";

const API_KEY = "fake-erp-key-for-tests";
const SEND_KEY = "invented-send-key";
const ORDER = {
  cliente: "C1",
  referenciaPortal: "invented-reference",
  itens: [{ produto: "P1", quantidade: 1 }],
};

const servers: Server[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

interface Received {
  line: string;
  headers: IncomingMessage["headers"];
  body: string;
}

// A local server stands for the ERP, so the native fetch does the HTTP work.
async function startErp(
  answer: (response: ServerResponse, call: number) => void,
  extra: { logger?: ErpLogger; now?: () => number } = {},
) {
  const received: Received[] = [];
  const server = createServer((request, response) => {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => {
      body += chunk;
    });
    request.on("end", () => {
      received.push({
        line: `${request.method ?? ""} ${request.url ?? ""}`,
        headers: request.headers,
        body,
      });
      answer(response, received.length);
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address() as AddressInfo;
  const openSession = createErpSendSessions({
    baseUrl: `http://127.0.0.1:${String(port)}`,
    apiKey: API_KEY,
    ...extra,
  });
  return { openSession, received, lines: () => received.map((r) => r.line) };
}

function sendJson(response: ServerResponse, status: number, body: unknown) {
  response
    .writeHead(status, { "content-type": "application/json" })
    .end(JSON.stringify(body));
}

// Answers the headers and part of the body, and never finishes.
function stall(response: ServerResponse) {
  response.writeHead(200, { "content-type": "application/json" });
  response.write("{");
}

// Closes the connection without an answer, as a network failure does.
function dropConnection(response: ServerResponse) {
  response.destroy();
}

function problem(response: ServerResponse, status: number, body?: unknown) {
  response
    .writeHead(status, {
      "content-type": "application/problem+json",
      ...(status === 429 || status === 503 ? { "retry-after": "1" } : {}),
    })
    .end(body === undefined ? "" : JSON.stringify(body));
}

describe("ERP order post", () => {
  it("sends the order once with its identity and reads the acceptance", async () => {
    const accepted = createFakeOrderErp().register(ORDER);
    const erp = await startErp((response) => {
      sendJson(response, 201, accepted);
    });

    const result = await erp.openSession().postOrder(ORDER, SEND_KEY);

    expect(result).toEqual({ kind: "accepted", order: accepted });
    expect(erp.lines()).toEqual(["POST /v1/pedidos"]);
    expect(erp.received[0]?.headers).toMatchObject({
      "x-api-key": API_KEY,
      "idempotency-key": SEND_KEY,
      "content-type": "application/json",
    });
    expect(JSON.parse(erp.received[0]?.body ?? "")).toEqual(ORDER);
  });

  it("does not accept a 202 that carries a matching order", async () => {
    const registered = createFakeOrderErp().register(ORDER);
    const erp = await startErp((response) => {
      sendJson(response, 202, registered);
    });

    const result = await erp.openSession().postOrder(ORDER, SEND_KEY);

    expect(result).toEqual({ kind: "uncertain" });
    expect(erp.lines()).toEqual(["POST /v1/pedidos"]);
  });

  it.each([
    ["invalid JSON", 201, "{not json"],
    ["a body outside the contract", 201, '{"numero":"invalid"}'],
    ["a key conflict", 409, "{}"],
    ["a server error", 500, "{}"],
    ["an undocumented status", 418, "{}"],
  ])(
    "posts once and classifies %s as uncertain",
    async (_name, status, body) => {
      const erp = await startErp((response) => {
        response.writeHead(status).end(body);
      });

      const result = await erp.openSession().postOrder(ORDER, SEND_KEY);

      expect(result).toEqual({ kind: "uncertain" });
      expect(erp.lines()).toEqual(["POST /v1/pedidos"]);
    },
  );

  it.each([307, 308])(
    "posts once, never follows a %i redirect and classifies it as uncertain",
    async (status) => {
      const erp = await startErp((response) => {
        response.writeHead(status, { location: "/redirected" }).end();
      });

      const result = await erp.openSession().postOrder(ORDER, SEND_KEY);

      expect(result).toEqual({ kind: "uncertain" });
      expect(erp.lines()).toEqual(["POST /v1/pedidos"]);
    },
  );

  it.each([400, 401])(
    "posts once and classifies a %i as not created",
    async (status) => {
      const erp = await startErp((response) => {
        problem(response, status);
      });

      const result = await erp.openSession().postOrder(ORDER, SEND_KEY);

      expect(result).toEqual({ kind: "not-created" });
      expect(erp.lines()).toEqual(["POST /v1/pedidos"]);
    },
  );
});

describe("ERP order post refusal", () => {
  it("posts once and keeps only the fields of a 422", async () => {
    const erp = await startErp((response) => {
      problem(response, 422, {
        title: "Invented",
        erros: [
          { campo: "cliente", mensagem: "Invented customer message" },
          { campo: "itens[0].produto", mensagem: "Invented product message" },
        ],
      });
    });

    const result = await erp.openSession().postOrder(ORDER, SEND_KEY);

    expect(result).toEqual({
      kind: "refused",
      fields: ["cliente", "itens[0].produto"],
    });
    expect(JSON.stringify(result)).not.toContain("message");
    expect(erp.lines()).toEqual(["POST /v1/pedidos"]);
  });

  it.each([
    ["no body", ""],
    ["an unreadable body", "{not json"],
    ["a body without errors", '{"title":"Invented"}'],
    ["an empty error list", '{"erros":[]}'],
    ["errors outside the contract", '{"erros":[{"campo":7}]}'],
  ])(
    "classifies a 422 with %s as a refusal without fields",
    async (_n, body) => {
      const erp = await startErp((response) => {
        response.writeHead(422).end(body);
      });

      const result = await erp.openSession().postOrder(ORDER, SEND_KEY);

      expect(result).toEqual({ kind: "refused", fields: [] });
      expect(erp.lines()).toEqual(["POST /v1/pedidos"]);
    },
  );
});

describe("ERP order post retries", () => {
  it.each([429, 503])(
    "retries a %i with the same body and key and reads the acceptance",
    async (status) => {
      const accepted = createFakeOrderErp().register(ORDER);
      const erp = await startErp((response, call) => {
        if (call === 1) {
          problem(response, status);
        } else {
          sendJson(response, 201, accepted);
        }
      });

      const result = await erp.openSession().postOrder(ORDER, SEND_KEY);

      expect(result).toEqual({ kind: "accepted", order: accepted });
      expect(erp.lines()).toEqual(["POST /v1/pedidos", "POST /v1/pedidos"]);
      for (const call of erp.received) {
        expect(call.headers["idempotency-key"]).toBe(SEND_KEY);
        expect(call.headers["x-api-key"]).toBe(API_KEY);
        expect(JSON.parse(call.body)).toEqual(ORDER);
      }
    },
  );

  it("retries a network error and reads the acceptance", async () => {
    const accepted = createFakeOrderErp().register(ORDER);
    const erp = await startErp((response, call) => {
      if (call === 1) {
        dropConnection(response);
      } else {
        sendJson(response, 201, accepted);
      }
    });

    const result = await erp.openSession().postOrder(ORDER, SEND_KEY);

    expect(result).toEqual({ kind: "accepted", order: accepted });
    expect(erp.received.map((call) => call.headers["idempotency-key"])).toEqual(
      [SEND_KEY, SEND_KEY],
    );
    expect(erp.received[0]?.body).toBe(erp.received[1]?.body);
  });

  it.each([429, 503])(
    "stops after 3 attempts and classifies a persistent %i as not created",
    async (status) => {
      const erp = await startErp((response) => {
        problem(response, status);
      });

      const result = await erp.openSession().postOrder(ORDER, SEND_KEY);

      expect(result).toEqual({ kind: "not-created" });
      expect(erp.received).toHaveLength(3);
    },
  );

  it("stops after 3 attempts and classifies persistent network errors as uncertain", async () => {
    const erp = await startErp(dropConnection);

    const result = await erp.openSession().postOrder(ORDER, SEND_KEY);

    expect(result).toEqual({ kind: "uncertain" });
    expect(erp.received).toHaveLength(3);
  });

  it("keeps an ambiguous attempt uncertain after a later 503", async () => {
    const erp = await startErp((response, call) => {
      if (call === 2) {
        dropConnection(response);
      } else {
        problem(response, 503);
      }
    });

    const result = await erp.openSession().postOrder(ORDER, SEND_KEY);

    expect(result).toEqual({ kind: "uncertain" });
    expect(erp.received).toHaveLength(3);
  });

  it("lets a later 422 override an ambiguous attempt", async () => {
    const erp = await startErp((response, call) => {
      if (call === 1) {
        dropConnection(response);
      } else {
        problem(response, 422, {
          erros: [{ campo: "cliente", mensagem: "x" }],
        });
      }
    });

    const result = await erp.openSession().postOrder(ORDER, SEND_KEY);

    expect(result).toEqual({ kind: "refused", fields: ["cliente"] });
    expect(erp.received).toHaveLength(2);
  });

  it.each([400, 401])(
    "keeps an ambiguous attempt uncertain after a later %i",
    async (status) => {
      const erp = await startErp((response, call) => {
        if (call === 1) {
          dropConnection(response);
        } else {
          problem(response, status);
        }
      });

      const result = await erp.openSession().postOrder(ORDER, SEND_KEY);

      expect(result).toEqual({ kind: "uncertain" });
      expect(erp.received).toHaveLength(2);
    },
  );

  it("does not retry a definitive answer after a transient one", async () => {
    const erp = await startErp((response, call) => {
      problem(response, call === 1 ? 503 : 401);
    });

    const result = await erp.openSession().postOrder(ORDER, SEND_KEY);

    expect(result).toEqual({ kind: "not-created" });
    expect(erp.received).toHaveLength(2);
  });

  it("waits at most 500 ms even when the ERP asks for a minute", async () => {
    const accepted = createFakeOrderErp().register(ORDER);
    const erp = await startErp((response, call) => {
      if (call === 1) {
        response.writeHead(429, { "retry-after": "60" }).end();
      } else {
        sendJson(response, 201, accepted);
      }
    });
    const startedAt = Date.now();

    await erp.openSession().postOrder(ORDER, SEND_KEY);

    const elapsed = Date.now() - startedAt;
    expect(elapsed).toBeGreaterThanOrEqual(450);
    expect(elapsed).toBeLessThan(1_500);
  });

  it("waits a short backoff within the cap when no hint is sent", async () => {
    const erp = await startErp((response) => {
      response.writeHead(503).end();
    });
    const startedAt = Date.now();

    await erp.openSession().postOrder(ORDER, SEND_KEY);

    // Two waits of at most 500 ms each.
    expect(Date.now() - startedAt).toBeLessThan(1_500);
    expect(erp.received).toHaveLength(3);
  });

  it("starts no further attempt when the budget no longer allows a post", async () => {
    let elapsed = 0;
    const erp = await startErp(
      (response) => {
        // The budget runs out once the first attempt has been answered.
        elapsed = 15_000;
        problem(response, 503);
      },
      { now: () => 1_000 + elapsed },
    );

    const result = await erp.openSession().postOrder(ORDER, SEND_KEY);

    expect(erp.received).toHaveLength(1);
    expect(result).toEqual({ kind: "not-created" });
  });

  it("logs no body, key or credential across retries", async () => {
    const warn = vi.fn();
    const erp = await startErp(
      (response) => {
        problem(response, 503, {
          erros: [{ campo: "cliente", mensagem: "secret" }],
        });
      },
      { logger: { warn } },
    );

    await erp.openSession().postOrder(ORDER, SEND_KEY);

    const logged = JSON.stringify(warn.mock.calls);
    for (const value of [
      SEND_KEY,
      API_KEY,
      ORDER.cliente,
      "secret",
      ORDER.referenciaPortal,
    ]) {
      expect(logged).not.toContain(value);
    }
  });
});

describe("ERP send reads", () => {
  const product = erpProduct(1);

  function readProduct(session: ErpSendSession) {
    return session.reads.erpGet("/v1/produtos/P1", erpProductSchema);
  }

  it("retries once without waiting as long as the ERP asks", async () => {
    const erp = await startErp((response, call) => {
      if (call === 1) {
        response.writeHead(429, { "retry-after": "60" }).end();
      } else {
        sendJson(response, 200, product);
      }
    });

    // The test timeout is far below the 60 seconds asked.
    await expect(readProduct(erp.openSession())).resolves.toEqual(product);

    expect(erp.lines()).toEqual(["GET /v1/produtos/P1", "GET /v1/produtos/P1"]);
    expect(erp.received[0]?.headers["x-api-key"]).toBe(API_KEY);
  });

  it("gives up after the second attempt", async () => {
    const erp = await startErp((response) => {
      response.writeHead(503).end();
    });

    await expect(readProduct(erp.openSession())).rejects.toMatchObject({
      kind: "http",
      status: 503,
      attempts: 2,
    });

    expect(erp.received).toHaveLength(2);
  });
});

describe("ERP send deadline", () => {
  it("allows a post only while enough of the budget is left", async () => {
    let elapsed = 0;
    const session = (
      await startErp(
        (response) => {
          response.writeHead(500).end();
        },
        { now: () => 1_000 + elapsed },
      )
    ).openSession();

    elapsed = 14_999;
    expect(session.canPost()).toBe(true);
    elapsed = 15_000;
    expect(session.canPost()).toBe(false);
  });

  // The session deadline is the first signal it creates; the test expires it.
  async function openWithDeadline() {
    const deadline = new AbortController();
    const erp = await startErp(stall);
    const timeout = vi
      .spyOn(AbortSignal, "timeout")
      .mockReturnValueOnce(deadline.signal);
    const session = erp.openSession();
    expect(timeout).toHaveBeenCalledWith(18_000);
    return { erp, session, deadline };
  }

  it("bounds the body of a read and starts no request after expiring", async () => {
    const { erp, session, deadline } = await openWithDeadline();

    const read = session.reads.erpGet("/v1/produtos/P1", erpProductSchema);
    const failure = expect(read).rejects.toMatchObject({
      kind: "timeout",
      attempts: 2,
    });
    await vi.waitFor(() => {
      expect(erp.received).toHaveLength(1);
    });
    deadline.abort();

    await failure;
    expect(erp.received).toHaveLength(1);
  });

  it("reports an unknown outcome when it expires during the post", async () => {
    const { erp, session, deadline } = await openWithDeadline();

    const posted = session.postOrder(ORDER, SEND_KEY);
    await vi.waitFor(() => {
      expect(erp.received).toHaveLength(1);
    });
    deadline.abort();

    await expect(posted).resolves.toEqual({ kind: "uncertain" });
    expect(erp.lines()).toEqual(["POST /v1/pedidos"]);
  });

  it("does not post once the deadline has expired", async () => {
    const { erp, session, deadline } = await openWithDeadline();
    deadline.abort();

    await expect(session.postOrder(ORDER, SEND_KEY)).resolves.toEqual({
      kind: "not-created",
    });

    expect(erp.received).toEqual([]);
  });
});
