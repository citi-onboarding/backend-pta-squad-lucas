import { describe, expect, it } from "vitest";

import { customerFromErp, receivableFromErp } from "./erp-records.js";
import { erpCustomerSchema, erpReceivableSchema } from "./erp-schemas.js";

// Change s3-09-customer-refresh: the one conversion of ERP records used by the
// synchronization and by the one-customer refresh. Invented records only.
const customer = erpCustomerSchema.parse({
  codigo: "C0042",
  razaoSocial: "Mercado Invented Ltda",
  cnpj: "12345678000190",
  cidade: "Recife",
  uf: "PE",
  segmento: "Varejo",
  limiteCreditoCentavos: 1_500_000,
  vendedor: "Seller Invented",
  dataCadastro: "2026-01-10",
  status: "BLOQUEADO",
  atualizadoEm: "2026-11-20T10:00:00-03:00",
});

const receivable = erpReceivableSchema.parse({
  numero: 1234,
  cliente: "C0042",
  pedidoErp: 5678,
  parcela: "2/3",
  valorCentavos: 300_000,
  emissao: "2026-10-05",
  vencimento: "2026-11-04",
  pagamento: null,
  status: "EM_ABERTO",
  atualizadoEm: "2026-11-20T10:00:00-03:00",
});

describe("ERP record conversion", () => {
  it("converts a customer to the stored fields", () => {
    expect(customerFromErp(customer)).toEqual({
      erpId: "C0042",
      name: "Mercado Invented Ltda",
      cnpj: "12345678000190",
      city: "Recife",
      state: "PE",
      segment: "Varejo",
      status: "BLOCKED",
      creditLimitCents: 1_500_000,
      erpSellerName: "Seller Invented",
    });
  });

  it.each([
    ["ATIVO", "ACTIVE"],
    ["BLOQUEADO", "BLOCKED"],
    ["INATIVO", "INACTIVE"],
  ] as const)("maps the customer status %s to %s", (erp, stored) => {
    expect(customerFromErp({ ...customer, status: erp }).status).toBe(stored);
  });

  it("converts an open receivable with plain dates stored as midnight UTC", () => {
    expect(receivableFromErp(receivable)).toEqual({
      erpId: 1234,
      customerErpId: "C0042",
      erpOrderNumber: 5678,
      installment: "2/3",
      amountCents: 300_000,
      issuedAt: new Date("2026-10-05T00:00:00.000Z"),
      dueDate: new Date("2026-11-04T00:00:00.000Z"),
      paidAt: null,
      status: "OPEN",
    });
  });

  it.each([
    ["PAGO", "PAID"],
    ["EM_ABERTO", "OPEN"],
    ["VENCIDO", "OVERDUE"],
  ] as const)("maps the receivable status %s to %s", (erp, stored) => {
    expect(receivableFromErp({ ...receivable, status: erp }).status).toBe(
      stored,
    );
  });

  it("keeps the payment date of a paid receivable", () => {
    const paid = receivableFromErp({
      ...receivable,
      status: "PAGO",
      pagamento: "2026-11-03",
    });

    expect(paid.paidAt).toEqual(new Date("2026-11-03T00:00:00.000Z"));
  });
});
