import type { Database } from "../../shared/database/create-database.js";
import type { Prisma } from "../../shared/database/generated/client.js";
import { orderItemsQuery } from "./order-items-query.js";
import type {
  OrderListCriteria,
  OrderTrackingRepository,
} from "./order-tracking.service.js";
import type { OrderActor } from "./orders.service.js";

// Role-based visibility (RN-08, S3-08): a seller reaches every order assigned
// to them whose customer is still in their portfolio (including drafts created
// by a manager); manager and finance reach orders from every seller.
function visibleTo({ id, role }: OrderActor): Prisma.OrderWhereInput {
  if (role === "SELLER") {
    return {
      sellerId: id,
      customer: { sellerId: id },
    };
  }
  return {};
}

// The role scope, the filters and the cursor all apply at once: each is a
// separate condition of the same AND, so none can expand another.
function listConditions(
  actor: OrderActor,
  { customerId, sellerId, status, after }: OrderListCriteria,
): Prisma.OrderWhereInput[] {
  const conditions: Prisma.OrderWhereInput[] = [visibleTo(actor)];
  if (customerId) {
    conditions.push({ customerId });
  }
  if (sellerId) {
    conditions.push({ sellerId });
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
  seller: { select: { id: true, name: true } },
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
  find(actor: OrderActor, orderId: string) {
    return this.database.$transaction(
      (transaction) =>
        transaction.order.findFirst({
          where: { id: orderId, AND: [visibleTo(actor)] },
          select: detailSelect,
        }),
      { isolationLevel: "RepeatableRead" },
    );
  }
}
