import {
  cutAtExportLimit,
  EXPORT_READ_LIMIT,
} from "../../shared/spreadsheet/spreadsheet.js";
import { notFound } from "./not-found.js";
import { encodeCursor } from "./order-cursor.js";
import type { CursorPosition } from "./order-cursor.js";
import type { OrderStatus } from "./order-send.schemas.js";
import { ORDER_PAGE_SIZE } from "./order-tracking.schemas.js";
import type {
  OrderExportQuery,
  OrderHistoryEntry,
  OrderTrackingQuery,
  TrackedOrder,
  TrackedOrderList,
  TrackedOrderSummary,
} from "./order-tracking.schemas.js";
import type { OrderActor } from "./orders.service.js";

export type TrackedOrderRow = Omit<TrackedOrderSummary, "createdAt"> & {
  createdAt: Date;
  erpTotalCents: number | null;
};

export type TrackedOrderDetailRow = TrackedOrderRow & {
  updatedAt: Date;
  justification: string | null;
  rejectionReason: string | null;
  items: TrackedOrder["items"];
  // Oldest first, entries of one instant in recording order.
  statusHistory: (Omit<OrderHistoryEntry, "occurredAt"> & {
    occurredAt: Date;
  })[];
};

export interface OrderListCriteria {
  customerId?: string | undefined;
  sellerId?: string | undefined;
  status?: OrderStatus | undefined;
  after?: CursorPosition | undefined;
  take: number;
}

// Every read is limited to the orders of one user.
export interface OrderTrackingRepository {
  // Newest creation first, ties by descending ID.
  list: (
    owner: OrderActor,
    criteria: OrderListCriteria,
  ) => Promise<TrackedOrderRow[]>;
  // Items by product code, then item ID.
  find: (
    owner: OrderActor,
    orderId: string,
  ) => Promise<TrackedOrderDetailRow | null>;
}

// The rows of an order export, at most the export limit.
export interface OrderExport {
  orders: TrackedOrderSummary[];
  // More orders matched than the file holds.
  truncated: boolean;
  generatedAt: Date;
}

// The ERP total is the final amount of an order it accepted.
function toSummary({
  createdAt,
  totalCents,
  erpTotalCents,
  ...order
}: TrackedOrderRow): TrackedOrderSummary {
  return {
    ...order,
    createdAt: createdAt.toISOString(),
    totalCents: erpTotalCents ?? totalCents,
  };
}

function toDetail({
  updatedAt,
  items,
  statusHistory,
  justification,
  rejectionReason,
  ...row
}: TrackedOrderDetailRow): TrackedOrder {
  return {
    ...toSummary(row),
    justification,
    rejectionReason,
    updatedAt: updatedAt.toISOString(),
    reviewedTotalCents: row.totalCents,
    erpTotalCents: row.erpTotalCents,
    items,
    history: statusHistory.map((entry) => ({
      ...entry,
      occurredAt: entry.occurredAt.toISOString(),
    })),
  };
}

export class OrderTrackingService {
  constructor(
    private readonly repository: OrderTrackingRepository,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async list(
    actor: OrderActor,
    { customerId, sellerId, status, cursor }: OrderTrackingQuery,
  ): Promise<TrackedOrderList> {
    // One row beyond the page tells whether more orders follow.
    const rows = await this.repository.list(actor, {
      customerId,
      sellerId,
      status,
      after: cursor,
      take: ORDER_PAGE_SIZE + 1,
    });
    const orders = rows.slice(0, ORDER_PAGE_SIZE).map(toSummary);
    const last = orders.at(-1);
    return {
      orders,
      nextCursor:
        rows.length > ORDER_PAGE_SIZE && last
          ? encodeCursor({ createdAt: last.createdAt, id: last.id })
          : null,
    };
  }

  // The same list with the export limit and no cursor, so the file follows
  // the screen.
  async exportList(
    actor: OrderActor,
    { customerId, sellerId, status }: OrderExportQuery,
  ): Promise<OrderExport> {
    const generatedAt = this.now();
    const { rows, truncated } = cutAtExportLimit(
      await this.repository.list(actor, {
        customerId,
        sellerId,
        status,
        take: EXPORT_READ_LIMIT,
      }),
    );
    return { orders: rows.map(toSummary), truncated, generatedAt };
  }

  // Another user's order answers like a missing one.
  async read(actor: OrderActor, orderId: string): Promise<TrackedOrder> {
    const order = await this.repository.find(actor, orderId);
    if (!order) {
      throw notFound();
    }
    return toDetail(order);
  }
}
