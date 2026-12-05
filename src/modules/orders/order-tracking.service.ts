import { notFound } from "./not-found.js";
import { encodeCursor } from "./order-cursor.js";
import type { CursorPosition } from "./order-cursor.js";
import type { OrderStatus } from "./order-send.schemas.js";
import { ORDER_PAGE_SIZE } from "./order-tracking.schemas.js";
import type {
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

export interface OrderListCriteria {
  customerId?: string | undefined;
  status?: OrderStatus | undefined;
  after?: CursorPosition | undefined;
  take: number;
}

// Every read is limited to the orders of one user.
export interface OrderTrackingRepository {
  // Newest creation first, ties by descending ID.
  list: (
    userId: string,
    criteria: OrderListCriteria,
  ) => Promise<TrackedOrderRow[]>;
  find: (userId: string, orderId: string) => Promise<TrackedOrder | null>;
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

export class OrderTrackingService {
  constructor(private readonly repository: OrderTrackingRepository) {}

  async list(
    actor: OrderActor,
    { customerId, status, cursor }: OrderTrackingQuery,
  ): Promise<TrackedOrderList> {
    // One row beyond the page tells whether more orders follow.
    const rows = await this.repository.list(actor.id, {
      customerId,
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

  // Another user's order answers like a missing one.
  async read(actor: OrderActor, orderId: string): Promise<TrackedOrder> {
    const order = await this.repository.find(actor.id, orderId);
    if (!order) {
      throw notFound();
    }
    return order;
  }
}
