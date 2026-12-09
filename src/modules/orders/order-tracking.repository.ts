import type { Database } from "../../shared/database/create-database.js";
import type { Prisma } from "../../shared/database/generated/client.js";
import { orderItemsQuery } from "./order-items-query.js";
import type {
  OrderListCriteria,
  OrderTrackingRepository,
} from "./order-tracking.service.js";
import type { OrderActor } from "./orders.service.js";

// The orders a user created (RN-08, ADR-0015). An order saved without a
// creator belongs to its assigned seller. A seller also needs the customer in
// their current portfolio; a manager reaches every customer.
function ownedBy({ id, role }: OrderActor): Prisma.OrderWhereInput {
  return {
    OR: [{ createdById: id }, { createdById: null, sellerId: id }],
    ...(role === "SELLER" ? { customer: { sellerId: id } } : {}),
  };
}

// The owner rule, the filters and the cursor all apply at once: each is a
// separate condition of the same AND, so none can replace another.
function listConditions(
  owner: OrderActor,
  { customerId, status, after }: OrderListCriteria,
): Prisma.OrderWhereInput[] {
  const conditions = [ownedBy(owner)];
  if (customerId) {
    conditions.push({ customerId });
  }
  if (status) {
    conditions.push({ status });
  }
  if (after) {
    conditions.push({
      OR: [
        { createdAt: { lt: after.createdAt } },
        { createdAt: after.createdAt, id: { lt: after.id } },
      ],
    });
  }
  return conditions;
}

const summarySelect = {
  id: true,
  status: true,
  createdAt: true,
  totalCents: true,
  erpTotalCents: true,
  erpOrderNumber: true,
  customer: { select: { id: true, erpId: true, name: true } },
} satisfies Prisma.OrderSelect;

const detailSelect = {
  ...summarySelect,
  updatedAt: true,
  justification: true,
  rejectionReason: true,
  items: orderItemsQuery,
  statusHistory: {
    orderBy: [{ occurredAt: "asc" }, { sequence: "asc" }],
    select: {
      occurredAt: true,
      previousStatus: true,
      nextStatus: true,
      reason: true,
      actor: { select: { id: true, name: true } },
    },
  },
} satisfies Prisma.OrderSelect;

export class PrismaOrderTrackingRepository implements OrderTrackingRepository {
  constructor(private readonly database: Database) {}

  list(owner: OrderActor, criteria: OrderListCriteria) {
    return this.database.order.findMany({
      where: { AND: listConditions(owner, criteria) },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: criteria.take,
      select: summarySelect,
    });
  }

  // One snapshot, so that the status, items and history agree with each other.
  find(owner: OrderActor, orderId: string) {
    return this.database.$transaction(
      (transaction) =>
        transaction.order.findFirst({
          where: { id: orderId, AND: [ownedBy(owner)] },
          select: detailSelect,
        }),
      { isolationLevel: "RepeatableRead" },
    );
  }
}
