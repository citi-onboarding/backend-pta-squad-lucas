import { randomBytes } from "node:crypto";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const teamOrigin = "https://pta-erp-api.onrender.com";
const pageSize = 50;
const pageLimit = 10;
const validField = /^[a-zA-Z][a-zA-Z0-9_.[\]-]{0,79}$/;
const isOrderNumber = (value) => Number.isSafeInteger(value) && value > 0;

function plan(customer, product) {
  const runId = randomBytes(10).toString("hex");
  const reference = (label) => `teste-${runId}-${label}`;
  const order = (label, cliente, produto, quantidade) => ({
    cliente,
    itens: [{ produto, quantidade }],
    referenciaPortal: reference(label),
  });
  const initial = order("base", customer, product, 1);
  return {
    runId,
    initial,
    different: order("base", customer, product, 2),
    invalidCustomer: order("cliente", reference("x"), product, 1),
    invalidProduct: order("produto", customer, reference("x"), 1),
    zeroQuantity: order("zero", customer, product, 0),
    correctedQuantity: order("zero", customer, product, 1),
  };
}

export async function probe({
  origin,
  apiKey,
  customer,
  product,
  transport = fetch,
}) {
  const {
    runId,
    initial,
    different,
    invalidCustomer,
    invalidProduct,
    zeroQuantity,
    correctedQuantity,
  } = plan(customer, product);
  const references = new Set(
    [initial, invalidCustomer, invalidProduct, zeroQuantity].map(
      (body) => body.referenciaPortal,
    ),
  );
  const results = [];

  async function request(method, path, order) {
    const started = performance.now();
    let response;
    try {
      response = await transport(new URL(path, origin), {
        method,
        headers: {
          "X-Api-Key": apiKey,
          ...(order && {
            "Content-Type": "application/json",
            "Idempotency-Key": order.referenciaPortal,
          }),
        },
        body: order ? JSON.stringify(order) : undefined,
        redirect: "error",
        signal: AbortSignal.timeout(20_000),
      });
      const body = await response.json();
      return {
        status: response.status,
        elapsedMs: Math.round(performance.now() - started),
        body,
      };
    } catch (error) {
      return {
        status: response?.status ?? null,
        elapsedMs: Math.round(performance.now() - started),
        error:
          error?.name === "TimeoutError"
            ? "timeout"
            : "invalid-response-or-network",
        body: null,
      };
    }
  }

  async function post(label, order) {
    const { body, ...http } = await request("POST", "/v1/pedidos", order);
    const result = {
      label,
      reference: order.referenciaPortal,
      ...http,
      orderNumber: isOrderNumber(body?.numero) ? body.numero : null,
      erpStatus: body?.status === "RECEBIDO" ? "RECEBIDO" : null,
      referenceMatches: body?.referenciaPortal === order.referenciaPortal,
      fields: Array.isArray(body?.erros)
        ? body.erros
            .slice(0, 20)
            .map((item) => item?.campo)
            .filter(
              (field) => typeof field === "string" && validField.test(field),
            )
        : [],
    };
    results.push(result);
    return result;
  }

  async function list(label) {
    const pages = [];
    const matches = [];
    const seenNumbers = new Set();
    let total;
    let totalPages;
    let stable = true;

    for (let page = 1; page <= pageLimit; page += 1) {
      const path = `/v1/pedidos?pagina=${page}&tamanho=${pageSize}`;
      const { body, ...http } = await request("GET", path);
      pages.push({ page, ...http });
      if (
        http.status !== 200 ||
        !Array.isArray(body?.dados) ||
        body.pagina !== page ||
        !Number.isSafeInteger(body.totalPaginas) ||
        body.totalPaginas < 0 ||
        !Number.isSafeInteger(body.total) ||
        body.total < 0
      ) {
        stable = false;
        break;
      }
      totalPages ??= body.totalPaginas;
      total ??= body.total;
      stable &&= total === body.total && totalPages === body.totalPaginas;
      for (const order of body.dados) {
        if (!isOrderNumber(order?.numero) || seenNumbers.has(order.numero)) {
          stable = false;
          continue;
        }
        seenNumbers.add(order.numero);
        if (references.has(order.referenciaPortal)) {
          matches.push({
            reference: order.referenciaPortal,
            orderNumber: order.numero,
          });
        }
      }
      if (page >= totalPages) break;
    }

    const complete =
      stable &&
      totalPages !== undefined &&
      pages.length >= totalPages &&
      seenNumbers.size === total;
    const result = { label, complete, pages, matches };
    results.push(result);
    return result;
  }

  const first = await post("create", initial);
  await list("immediate-lookup");
  if (
    !first.erpStatus ||
    !first.orderNumber ||
    !first.referenceMatches ||
    first.status < 200 ||
    first.status >= 300
  ) {
    return { runId, results, stopped: "baseline-order-not-confirmed" };
  }

  await post("same-key-same-content", initial);
  await post("same-key-different-content", different);
  await post("invalid-customer", invalidCustomer);
  await post("invalid-product", invalidProduct);
  const zero = await post("zero-quantity", zeroQuantity);
  const observed = await list("lookup-after-invalid");
  const zeroSeen = observed.matches.some(
    ({ reference }) => reference === zero.reference,
  );
  if (zero.status === 422 && observed.complete && !zeroSeen) {
    await post("corrected-quantity-same-key", correctedQuantity);
    await list("lookup-after-correction");
  } else {
    results.push({ label: "corrected-quantity-same-key", skipped: true });
  }
  return { runId, results, guarantee: "observations-only" };
}

async function main() {
  const { values } = parseArgs({
    options: {
      customer: { type: "string" },
      product: { type: "string" },
      execute: { type: "boolean" },
      help: { type: "boolean" },
    },
  });
  if (values.help) {
    console.log(
      "node erp-probe.mjs --customer CODE --product CODE [--execute]",
    );
    console.log(
      "With --execute, uses ERP_API_KEY from the environment and makes up to seven POSTs to the team ERP.",
    );
    console.log(
      "Use approved test codes. Results are written as JSON to stdout.",
    );
    return;
  }
  const customer = values.customer?.trim();
  const product = values.product?.trim();
  if (!customer || !product)
    throw new Error(
      "Provide approved test codes with --customer and --product.",
    );
  if (!values.execute) {
    console.log(
      JSON.stringify(
        { mode: "dry-run", maxPosts: 7, referencePrefix: "teste-" },
        null,
        2,
      ),
    );
    return;
  }
  const apiKey = process.env.ERP_API_KEY?.trim();
  if (!apiKey) throw new Error("ERP_API_KEY is missing from the environment.");
  const origin = new URL(process.env.ERP_API_URL || teamOrigin).origin;
  if (origin !== teamOrigin)
    throw new Error("Use the team ERP endpoint from .env.example.");
  const result = await probe({ origin, apiKey, customer, product });
  console.log(JSON.stringify(result, null, 2));
  if (result.stopped) process.exitCode = 1;
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
