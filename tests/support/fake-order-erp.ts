import { erpCustomer, erpProduct, erpReceivable } from "./fake-erp.js";

// Simulated ERP at the HTTP boundary. All data is invented and nothing here
// calls the network.
//
// Order fields follow the ERP OpenAPI 3.3.0. POST requires `cliente` and
// `itens`; the portal also sends `referenciaPortal`.

export interface SentLine {
  produto: string;
  quantidade: number;
}

export interface SentOrder {
  cliente: string;
  referenciaPortal: string;
  itens: SentLine[];
}

export interface ListedOrder extends SentOrder {
  numero: number;
  status: "RECEBIDO";
  itens: (SentLine & {
    descricao: string;
    precoUnitarioCentavos: number;
    subtotalCentavos: number;
  })[];
  valorTotalCentavos: number;
  criadoEm: string;
}

export interface ReceivedPost {
  idempotencyKey: string | null;
  body: SentOrder;
}

export interface Barrier {
  // Resolves when the first matching ERP call arrives.
  reached: Promise<void>;
  release: () => void;
}

type Stage = "product" | "customer" | "post" | "listing";

export type PostMode =
  | "accept"
  // The ERP registers the order and the response never arrives.
  | "lost-response"
  | "refuse-422"
  | "server-error"
  | "malformed-success"
  // The ERP answers with these statuses, never registering the order.
  | "bad-request-400"
  | "unauthorized-401"
  | "key-conflict-409"
  | "rate-limited-429"
  | "unavailable-503"
  | "redirect-307"
  // The connection fails before the ERP registers anything.
  | "network-error";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function page(records: unknown[], url: URL, undelivered = 0): Response {
  const size = Number(url.searchParams.get("tamanho") ?? "50");
  const number = Number(url.searchParams.get("pagina") ?? "1");
  return json({
    dados: records.slice((number - 1) * size, number * size),
    pagina: number,
    tamanho: size,
    total: records.length + undelivered,
    totalPaginas: Math.max(1, Math.ceil((records.length + undelivered) / size)),
  });
}

export function createFakeOrderErp() {
  const state = {
    customers: new Map<string, Record<string, unknown>>(),
    products: new Map<string, { price: number; active: boolean }>(),
    receivables: [] as ReturnType<typeof erpReceivable>[],
    orders: [] as ListedOrder[],
    posts: [] as ReceivedPost[],
    calls: [] as { method: string; path: string }[],
    postMode: "accept" as PostMode,
    // Modes for the next POSTs, one per attempt, before `postMode` applies.
    postScript: [] as PostMode[],
    // Body of the 422 answer, as problem+json.
    refusalBody: { title: "Invented refusal" } as unknown,
    // Runs when the order listing is requested.
    onListing: undefined as (() => void) | undefined,
    // Added to the accepted order total to simulate a different ERP total.
    totalOffsetCents: 0,
    // Added per product code to the accepted line price.
    lineOffsetCents: new Map<string, number>(),
    unavailable: new Set<Stage>(),
    // The order listing announces one record more than it ever delivers.
    incompleteListing: false,
  };
  const barriers = new Map<
    Stage,
    { arrive: () => void; released: Promise<void>; everyCall: boolean }
  >();

  // Holds the first call of a stage, or every call until released.
  function hold(stage: Stage, { everyCall = false } = {}): Barrier {
    let arrive!: () => void;
    let release!: () => void;
    const reached = new Promise<void>((resolve) => (arrive = resolve));
    const released = new Promise<void>((resolve) => (release = resolve));
    barriers.set(stage, { arrive, released, everyCall });
    return { reached, release };
  }

  // A held call still honours the caller's abort signal, as `fetch` does.
  async function pass(stage: Stage, signal?: AbortSignal | null) {
    const barrier = barriers.get(stage);
    if (!barrier) {
      return;
    }
    if (!barrier.everyCall) {
      barriers.delete(stage);
    }
    barrier.arrive();
    await new Promise<void>((resolve, reject) => {
      const abort = () => {
        reject(signal?.reason as Error);
      };
      if (signal?.aborted) {
        abort();
        return;
      }
      signal?.addEventListener("abort", abort, { once: true });
      void barrier.released.then(() => {
        signal?.removeEventListener("abort", abort);
        resolve();
      });
    });
  }

  function register(order: SentOrder): ListedOrder {
    const itens = order.itens.map((line) => {
      const precoUnitarioCentavos =
        (state.products.get(line.produto)?.price ?? 0) +
        (state.lineOffsetCents.get(line.produto) ?? 0);
      return {
        produto: line.produto,
        descricao: `Product Invented ${line.produto}`,
        quantidade: line.quantidade,
        precoUnitarioCentavos,
        subtotalCentavos: line.quantidade * precoUnitarioCentavos,
      };
    });
    const registered: ListedOrder = {
      numero: 70_001 + state.orders.length,
      status: "RECEBIDO",
      cliente: order.cliente,
      itens,
      valorTotalCentavos: itens.reduce(
        (sum, line) => sum + line.subtotalCentavos,
        state.totalOffsetCents,
      ),
      referenciaPortal: order.referenciaPortal,
      criadoEm: "2026-11-20T10:00:00-03:00",
    };
    state.orders.push(registered);
    return registered;
  }

  async function post(init: RequestInit): Promise<Response> {
    const body = JSON.parse(init.body as string) as SentOrder;
    state.posts.push({
      idempotencyKey: new Headers(init.headers).get("idempotency-key"),
      body,
    });
    await pass("post", init.signal);
    const mode = state.postScript.shift() ?? state.postMode;
    const problem = (status: number, headers: Record<string, string> = {}) =>
      new Response(JSON.stringify({ title: "Invented problem" }), {
        status,
        headers: { "content-type": "application/problem+json", ...headers },
      });
    switch (mode) {
      case "refuse-422":
        return new Response(JSON.stringify(state.refusalBody), {
          status: 422,
          headers: { "content-type": "application/problem+json" },
        });
      case "bad-request-400":
        return problem(400);
      case "unauthorized-401":
        return problem(401);
      case "key-conflict-409":
        return problem(409);
      case "rate-limited-429":
        return problem(429, { "retry-after": "1" });
      case "unavailable-503":
        return problem(503, { "retry-after": "1" });
      case "redirect-307":
        return new Response(null, {
          status: 307,
          headers: { location: "/v1/pedidos/redirected" },
        });
      case "network-error":
        throw new TypeError("fetch failed");
      case "server-error":
        return json({}, 500);
      case "malformed-success":
        return json({ unexpected: true }, 201);
      case "lost-response":
        // A replay of the same key does not register a second order.
        if (
          !state.orders.some(
            (o) => o.referenciaPortal === body.referenciaPortal,
          )
        ) {
          register(body);
        }
        throw new TypeError("fetch failed");
      default: {
        // A conforming ERP answers a replay of the same key and content with
        // the order it already holds.
        const existing = state.orders.find(
          (order) => order.referenciaPortal === body.referenciaPortal,
        );
        return json(existing ?? register(body), 201);
      }
    }
  }

  const fetch = async (
    input: string | URL | Request,
    init: RequestInit = {},
  ): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : input);
    const method = init.method ?? "GET";
    const path = url.pathname;
    state.calls.push({ method, path });

    if (path === "/v1/pedidos" && method === "POST") {
      return post(init);
    }
    const [, , resource, code] = path.split("/");
    if (resource === "pedidos") {
      await pass("listing", init.signal);
      state.onListing?.();
      if (state.unavailable.has("listing")) {
        return json({}, 503);
      }
      if (!code) {
        return page(state.orders, url, state.incompleteListing ? 1 : 0);
      }
      const order = state.orders.find((item) => String(item.numero) === code);
      return order ? json(order) : json({}, 404);
    }
    if (resource === "produtos") {
      await pass("product", init.signal);
      if (state.unavailable.has("product")) {
        return json({}, 503);
      }
      const products = [...state.products].map(([codigo, product]) =>
        erpProduct(1, {
          codigo,
          precoTabelaCentavos: product.price,
          ativo: product.active,
        }),
      );
      if (!code) {
        return page(products, url);
      }
      const found = products.find((product) => product.codigo === code);
      return found ? json(found) : json({}, 404);
    }
    if (resource === "clientes" && code) {
      await pass("customer", init.signal);
      if (state.unavailable.has("customer")) {
        return json({}, 503);
      }
      return json(
        erpCustomer(1, { codigo: code, ...state.customers.get(code) }),
      );
    }
    if (resource === "titulos") {
      return page(state.receivables, url);
    }
    return json({}, 404);
  };

  return { state, fetch, hold, register };
}
