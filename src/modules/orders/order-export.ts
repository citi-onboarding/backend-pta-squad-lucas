import {
  buildSpreadsheet,
  dateCell,
  reaisCell,
  textCell,
  wholeNumberCell,
} from "../../shared/spreadsheet/spreadsheet.js";
import type { SpreadsheetColumn } from "../../shared/spreadsheet/spreadsheet.js";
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

const COLUMNS: readonly SpreadsheetColumn<TrackedOrderSummary>[] = [
  {
    header: "Número no ERP",
    cell: (order) => wholeNumberCell(order.erpOrderNumber),
  },
  {
    header: "Código do cliente",
    cell: (order) => textCell(order.customer.erpId),
  },
  { header: "Nome do cliente", cell: (order) => textCell(order.customer.name) },
  {
    header: "Data de criação",
    cell: (order) => dateCell(new Date(order.createdAt)),
  },
  {
    header: "Situação",
    cell: (order) => textCell(ORDER_STATUS_LABELS[order.status]),
  },
  { header: "Total", cell: (order) => reaisCell(order.totalCents) },
];

export function ordersSpreadsheet(
  orders: readonly TrackedOrderSummary[],
): Promise<Buffer> {
  return buildSpreadsheet("Pedidos", COLUMNS, orders);
}
