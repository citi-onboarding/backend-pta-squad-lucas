import {
  csvLiteral,
  formatRecifeDate,
  formatReais,
  toCsv,
} from "../../shared/csv/csv.js";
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

const HEADER = [
  "Número no ERP",
  "Código do cliente",
  "Nome do cliente",
  "Data de criação",
  "Situação",
  "Total",
];

export function ordersCsv(orders: readonly TrackedOrderSummary[]): string {
  return toCsv(
    HEADER,
    orders.map((order) => [
      csvLiteral(
        order.erpOrderNumber === null ? "" : String(order.erpOrderNumber),
      ),
      order.customer.erpId,
      order.customer.name,
      csvLiteral(formatRecifeDate(new Date(order.createdAt))),
      ORDER_STATUS_LABELS[order.status],
      csvLiteral(formatReais(order.totalCents)),
    ]),
  );
}
