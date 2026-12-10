import {
  buildSpreadsheet,
  textCell,
} from "../../shared/spreadsheet/spreadsheet.js";
import type { SpreadsheetColumn } from "../../shared/spreadsheet/spreadsheet.js";
import type { CustomerSummary } from "./customers.schemas.js";

// The labels of the web customer screens (web: features/customers/lib/texts.ts).
export const CUSTOMER_STATUS_LABELS: Record<CustomerSummary["status"], string> =
  {
    ACTIVE: "Ativo",
    BLOCKED: "Bloqueado",
    INACTIVE: "Inativo",
    PROSPECT: "Prospecto",
  };

// The mask of the web screens. A stored value that is not 14 digits is
// written as stored.
function maskCnpj(cnpj: string): string {
  return cnpj.replace(
    /^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/,
    "$1.$2.$3/$4-$5",
  );
}

const COLUMNS: readonly SpreadsheetColumn<CustomerSummary>[] = [
  { header: "Código", cell: (customer) => textCell(customer.erpId) },
  { header: "Nome", cell: (customer) => textCell(customer.name) },
  { header: "CNPJ", cell: (customer) => textCell(maskCnpj(customer.cnpj)) },
  {
    header: "Situação",
    cell: (customer) => textCell(CUSTOMER_STATUS_LABELS[customer.status]),
  },
  {
    header: "Vendedor",
    cell: (customer) =>
      customer.seller === null ? null : textCell(customer.seller.name),
  },
];

export function customersSpreadsheet(
  customers: readonly CustomerSummary[],
): Promise<Buffer> {
  return buildSpreadsheet("Clientes", COLUMNS, customers);
}
