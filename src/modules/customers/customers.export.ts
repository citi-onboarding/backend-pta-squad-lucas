import { toCsv } from "../../shared/csv/csv.js";
import type { CustomerSummary } from "./customers.schemas.js";

// The labels of the web customer screens (web: features/customers/lib/texts.ts).
export const CUSTOMER_STATUS_LABELS: Record<CustomerSummary["status"], string> =
  {
    ACTIVE: "Ativo",
    BLOCKED: "Bloqueado",
    INACTIVE: "Inativo",
    PROSPECT: "Prospecto",
  };

const HEADER = ["Código", "Nome", "CNPJ", "Situação", "Vendedor"];

// The mask of the web screens. A stored value that is not 14 digits is
// written as stored.
function maskCnpj(cnpj: string): string {
  return cnpj.replace(
    /^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/,
    "$1.$2.$3/$4-$5",
  );
}

export function customersCsv(customers: readonly CustomerSummary[]): string {
  return toCsv(
    HEADER,
    customers.map((customer) => [
      customer.erpId,
      customer.name,
      maskCnpj(customer.cnpj),
      CUSTOMER_STATUS_LABELS[customer.status],
      customer.seller?.name ?? "",
    ]),
  );
}
