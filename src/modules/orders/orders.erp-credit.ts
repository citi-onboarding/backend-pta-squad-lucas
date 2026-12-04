import { getAvailableCreditCents } from "../../shared/credit/available-credit.js";
import type { ErpClient } from "../../shared/erp/erp-client.js";
import { ErpError } from "../../shared/erp/erp-error.js";
import {
  erpCustomerSchema,
  erpPageSchema,
  erpReceivableSchema,
} from "../../shared/erp/erp-schemas.js";
import type { ErpReceivable } from "../../shared/erp/erp-schemas.js";

// The documented maximum page size, and a bound on the quota one check spends.
const ERP_PAGE_SIZE = 50;
const ERP_MAX_PAGES = 100;
const erpReceivablePageSchema = erpPageSchema(erpReceivableSchema);

const erpCustomerStatus = {
  ATIVO: "ACTIVE",
  BLOQUEADO: "BLOCKED",
  INATIVO: "INACTIVE",
} as const;

const erpReceivableStatus = {
  PAGO: "PAID",
  EM_ABERTO: "OPEN",
  VENCIDO: "OVERDUE",
} as const;

// The available credit is only read for an active customer.
export type CurrentCredit =
  | { customerStatus: "ACTIVE"; availableCreditCents: number }
  | { customerStatus: "BLOCKED" | "INACTIVE"; availableCreditCents?: never };

// Answers null when the current data cannot be obtained or trusted.
export async function readCurrentCredit(
  erp: ErpClient,
  customerErpId: string,
): Promise<CurrentCredit | null> {
  try {
    const customer = await erp.erpGet(
      `/v1/clientes/${encodeURIComponent(customerErpId)}`,
      erpCustomerSchema,
    );
    if (customer.codigo !== customerErpId) {
      return null;
    }
    const customerStatus = erpCustomerStatus[customer.status];
    if (customerStatus !== "ACTIVE") {
      return { customerStatus };
    }
    const receivables = await readCurrentReceivables(erp, customerErpId);
    if (!receivables) {
      return null;
    }
    return {
      customerStatus,
      availableCreditCents: getAvailableCreditCents(
        customer.limiteCreditoCentavos,
        receivables.map((receivable) => ({
          amountCents: receivable.valorCentavos,
          status: erpReceivableStatus[receivable.status],
        })),
      ),
    };
  } catch (error) {
    if (error instanceof ErpError) {
      return null;
    }
    throw error;
  }
}

// Answers null unless every title of the customer arrived exactly as announced.
async function readCurrentReceivables(
  erp: ErpClient,
  customerErpId: string,
): Promise<ErpReceivable[] | null> {
  const receivables: ErpReceivable[] = [];
  let totalPages = 1;
  let total = 0;
  for (let page = 1; page <= totalPages; page += 1) {
    const query = new URLSearchParams({
      cliente: customerErpId,
      pagina: String(page),
      tamanho: String(ERP_PAGE_SIZE),
    });
    const list = await erp.erpGet(
      `/v1/titulos?${query.toString()}`,
      erpReceivablePageSchema,
    );
    if (page === 1) {
      totalPages = list.totalPaginas;
      total = list.total;
    }
    if (
      totalPages > ERP_MAX_PAGES ||
      list.pagina !== page ||
      list.dados.some((title) => title.cliente !== customerErpId)
    ) {
      return null;
    }
    receivables.push(...list.dados);
  }
  // A repeated title can stand in for a missing one and still match the count.
  const distinct = new Set(receivables.map((title) => title.numero)).size;
  return receivables.length === total && distinct === total
    ? receivables
    : null;
}
