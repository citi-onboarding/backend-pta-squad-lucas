import {
  buildSpreadsheet,
  dateCell,
  EXPORT_MAX_ROWS,
  formatDay,
  reaisCell,
  textCell,
  wholeNumberCell,
} from "../../shared/spreadsheet/spreadsheet.js";
import type {
  CellTone,
  SpreadsheetColumn,
} from "../../shared/spreadsheet/spreadsheet.js";
import type { OrderStatus } from "./order-send.schemas.js";
import type { TrackedOrderSummary } from "./order-tracking.schemas.js";

// The labels of the web order screens (web: features/orders/lib/order-status-labels.ts).
export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  DRAFT: "Rascunho",
  SENDING: "Enviando",
  SENT_TO_ERP: "Enviado ao ERP",
  SEND_ERROR: "Erro de envio",
  CREDIT_BLOCKED: "Crédito bloqueado",
  AWAITING_FINANCE: "Aguardando financeiro",
  APPROVED: "Aprovado",
  REJECTED: "Recusado",
};

// Accepted by the ERP or approved is good, refused or failed is bad, an order
// still on its way or waiting on someone is a warning, a draft is neutral.
const ORDER_STATUS_TONES: Record<OrderStatus, CellTone> = {
  DRAFT: "neutral",
  SENDING: "warning",
  SENT_TO_ERP: "positive",
  SEND_ERROR: "negative",
  CREDIT_BLOCKED: "negative",
  AWAITING_FINANCE: "warning",
  APPROVED: "positive",
  REJECTED: "negative",
};

// The same dash the web order screen shows when the ERP has no number yet.
const NO_ERP_NUMBER = "—";

const COLUMNS: readonly SpreadsheetColumn<TrackedOrderSummary>[] = [
  {
    header: "Número no ERP",
    // A dash, not an empty cell, so a missing number reads as "not there yet".
    cell: (order) =>
      order.erpOrderNumber === null
        ? textCell(NO_ERP_NUMBER)
        : wholeNumberCell(order.erpOrderNumber),
    align: "center",
  },
  {
    header: "Código do cliente",
    cell: (order) => textCell(order.customer.erpId),
    align: "center",
  },
  { header: "Nome do cliente", cell: (order) => textCell(order.customer.name) },
  {
    header: "Data de criação",
    cell: (order) => dateCell(new Date(order.createdAt)),
    align: "center",
  },
  {
    // The * points to the note under the table.
    header: "Situação *",
    cell: (order) => textCell(ORDER_STATUS_LABELS[order.status]),
    tone: (order) => ORDER_STATUS_TONES[order.status],
    align: "center",
  },
  {
    header: "Total (R$)",
    cell: (order) => reaisCell(order.totalCents),
    align: "right",
    sum: true,
  },
];

// Explains the two statuses that look alike. Only the first one exists until
// the finance approval screen is built.
const STATUS_FOOTNOTE =
  "* Enviado ao ERP = aceito direto pelo ERP · Aprovado = liberado pelo financeiro após bloqueio de crédito";

export interface OrdersExportInfo {
  readonly generatedAt: Date;
  readonly truncated: boolean;
}

export function ordersSpreadsheet(
  orders: readonly TrackedOrderSummary[],
  info: OrdersExportInfo,
): Promise<Buffer> {
  const count = `${String(orders.length)} ${orders.length === 1 ? "pedido" : "pedidos"}`;
  const parts = [`Exportado em ${formatDay(info.generatedAt)}`, count];
  if (info.truncated) {
    parts.push(
      `incompleto: limite de ${EXPORT_MAX_ROWS.toLocaleString("pt-BR")} linhas`,
    );
  }
  return buildSpreadsheet("Pedidos", COLUMNS, orders, {
    title: "Pedidos",
    subtitle: parts.join(" · "),
    totalText: count,
    footnote: STATUS_FOOTNOTE,
  });
}
