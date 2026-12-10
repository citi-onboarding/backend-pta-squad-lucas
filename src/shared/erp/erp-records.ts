import type { ErpCustomer, ErpReceivable } from "./erp-schemas.js";

// The one conversion of validated ERP records into stored fields, shared by the
// 30-minute synchronization and the one-customer refresh.

export interface ErpCustomerFields {
  erpId: string;
  name: string;
  cnpj: string;
  city: string;
  state: string;
  segment: string;
  status: "ACTIVE" | "BLOCKED" | "INACTIVE";
  creditLimitCents: number;
  erpSellerName: string;
}

export interface ErpReceivableFields {
  erpId: number;
  customerErpId: string;
  erpOrderNumber: number;
  installment: string;
  amountCents: number;
  issuedAt: Date;
  dueDate: Date;
  paidAt: Date | null;
  status: "PAID" | "OPEN" | "OVERDUE";
}

const customerStatus = {
  ATIVO: "ACTIVE",
  BLOQUEADO: "BLOCKED",
  INATIVO: "INACTIVE",
} as const;

const receivableStatus = {
  PAGO: "PAID",
  EM_ABERTO: "OPEN",
  VENCIDO: "OVERDUE",
} as const;

// ERP dates are plain dates; they are stored as midnight UTC.
function toDate(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

export function customerFromErp(record: ErpCustomer): ErpCustomerFields {
  return {
    erpId: record.codigo,
    name: record.razaoSocial,
    cnpj: record.cnpj,
    city: record.cidade,
    state: record.uf,
    segment: record.segmento,
    status: customerStatus[record.status],
    creditLimitCents: record.limiteCreditoCentavos,
    erpSellerName: record.vendedor,
  };
}

export function receivableFromErp(record: ErpReceivable): ErpReceivableFields {
  return {
    erpId: record.numero,
    customerErpId: record.cliente,
    erpOrderNumber: record.pedidoErp,
    installment: record.parcela,
    amountCents: record.valorCentavos,
    issuedAt: toDate(record.emissao),
    dueDate: toDate(record.vencimento),
    paidAt: record.pagamento === null ? null : toDate(record.pagamento),
    status: receivableStatus[record.status],
  };
}
