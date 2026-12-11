import {
  buildSpreadsheet,
  EXPORT_MAX_ROWS,
  formatDay,
  textCell,
} from "../../shared/spreadsheet/spreadsheet.js";
import type {
  CellTone,
  SpreadsheetColumn,
} from "../../shared/spreadsheet/spreadsheet.js";
import type { CustomerSummary } from "./customers.schemas.js";

// The labels of the web customer screens (web: features/customers/lib/texts.ts).
export const CUSTOMER_STATUS_LABELS: Record<CustomerSummary["status"], string> =
  {
    ACTIVE: "Ativo",
    BLOCKED: "Bloqueado",
    INACTIVE: "Inativo",
    PROSPECT: "Prospecto",
  };

// Active is good, blocked and inactive are to be looked at, a prospect is
// neutral.
const CUSTOMER_STATUS_TONES: Record<CustomerSummary["status"], CellTone> = {
  ACTIVE: "positive",
  BLOCKED: "negative",
  INACTIVE: "warning",
  PROSPECT: "neutral",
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
  {
    header: "Código",
    cell: (customer) => textCell(customer.erpId),
    align: "center",
  },
  { header: "Nome", cell: (customer) => textCell(customer.name) },
  {
    header: "CNPJ",
    cell: (customer) => textCell(maskCnpj(customer.cnpj)),
    align: "center",
  },
  {
    header: "Situação",
    cell: (customer) => textCell(CUSTOMER_STATUS_LABELS[customer.status]),
    tone: (customer) => CUSTOMER_STATUS_TONES[customer.status],
    align: "center",
  },
  {
    header: "Vendedor",
    cell: (customer) =>
      customer.seller === null ? null : textCell(customer.seller.name),
  },
];

export interface CustomersExportInfo {
  readonly generatedAt: Date;
  // The search the list was filtered with, if any.
  readonly query?: string | undefined;
  readonly truncated: boolean;
}

export function customersSpreadsheet(
  customers: readonly CustomerSummary[],
  info: CustomersExportInfo,
): Promise<Buffer> {
  const count = `${String(customers.length)} ${customers.length === 1 ? "cliente" : "clientes"}`;
  const parts = [`Exportado em ${formatDay(info.generatedAt)}`, count];
  if (info.query !== undefined && info.query !== "") {
    parts.push(`busca: ${info.query}`);
  }
  if (info.truncated) {
    parts.push(
      `incompleto: limite de ${EXPORT_MAX_ROWS.toLocaleString("pt-BR")} linhas`,
    );
  }
  return buildSpreadsheet("Clientes", COLUMNS, customers, {
    title: "Clientes",
    subtitle: parts.join(" · "),
    totalText: count,
  });
}
