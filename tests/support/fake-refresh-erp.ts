import type { z } from "zod";

import type { ErpClient } from "../../src/shared/erp/erp-client.js";
import { ErpError, issuePaths } from "../../src/shared/erp/erp-error.js";

// A fake ERP for the one-customer refresh: GET /v1/clientes/{codigo} and
// GET /v1/titulos?cliente=. Invented data only; nothing here calls the network.

export function erpCustomerRecord(
  code: string,
  overrides: Record<string, unknown> = {},
) {
  return {
    codigo: code,
    razaoSocial: `Refreshed ${code} Ltda`,
    cnpj: "12345678000190",
    cidade: "Olinda",
    uf: "PE",
    segmento: "Atacado",
    limiteCreditoCentavos: 2_000_000,
    vendedor: "Seller Invented",
    dataCadastro: "2026-01-10",
    status: "ATIVO",
    atualizadoEm: "2026-12-04T10:00:00-03:00",
    ...overrides,
  };
}

export function erpReceivableRecord(
  numero: number,
  code: string,
  overrides: Record<string, unknown> = {},
) {
  return {
    numero,
    cliente: code,
    pedidoErp: 70_000 + numero,
    parcela: "1/1",
    valorCentavos: 100_000,
    emissao: "2026-11-01",
    vencimento: "2026-12-20",
    pagamento: null,
    status: "EM_ABERTO",
    atualizadoEm: "2026-12-04T10:00:00-03:00",
    ...overrides,
  };
}

export function createFakeRefreshErp() {
  const state = {
    customers: new Map<string, unknown>(),
    receivables: [] as unknown[],
    perPage: 50,
    calls: [] as string[],
    // Thrown by every call whose path starts with the key.
    failures: new Map<string, Error>(),
    // Replaces the body of a receivables page.
    receivablesPage: undefined as ((page: number) => unknown) | undefined,
    // When set, every call waits for it before answering.
    gate: undefined as Promise<void> | undefined,
  };

  const erpGet = async <T extends z.ZodType>(
    path: string,
    schema: T,
  ): Promise<z.output<T>> => {
    state.calls.push(path);
    if (state.gate) {
      await state.gate;
    }
    const url = new URL(path, "https://erp.example.invalid");
    for (const [prefix, failure] of state.failures) {
      if (url.pathname.startsWith(prefix)) {
        throw failure;
      }
    }
    const body = bodyFor(url);
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      // Mirrors the real client: only field paths, never values.
      throw new ErpError({
        kind: "invalid-response",
        path: url.pathname,
        attempts: 1,
        status: 200,
        issues: issuePaths(parsed.error.issues),
      });
    }
    return parsed.data;
  };

  function bodyFor(url: URL): unknown {
    const customerPath = /^\/v1\/clientes\/([^/]+)$/.exec(url.pathname);
    if (customerPath) {
      const code = decodeURIComponent(customerPath[1] ?? "");
      const customer = state.customers.get(code);
      if (customer === undefined) {
        throw new ErpError({
          kind: "http",
          path: url.pathname,
          attempts: 1,
          status: 404,
        });
      }
      return customer;
    }
    if (url.pathname === "/v1/titulos") {
      const page = Number(url.searchParams.get("pagina") ?? "1");
      if (state.receivablesPage) {
        return state.receivablesPage(page);
      }
      const code = url.searchParams.get("cliente");
      const records = state.receivables.filter(
        (record) =>
          code === null || (record as { cliente?: unknown }).cliente === code,
      );
      return {
        dados: records.slice((page - 1) * state.perPage, page * state.perPage),
        pagina: page,
        tamanho: state.perPage,
        total: records.length,
        totalPaginas: Math.max(1, Math.ceil(records.length / state.perPage)),
      };
    }
    throw new Error(`Unexpected ERP path ${url.pathname}`);
  }

  return { state, erp: { erpGet } as Pick<ErpClient, "erpGet"> };
}
