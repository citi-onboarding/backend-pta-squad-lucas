import type { Database } from "../../shared/database/create-database.js";
import type { Prisma } from "../../shared/database/generated/client.js";
import type {
  OrderListCriteria,
  OrderTrackingRepository,
} from "./order-tracking.service.js";

// The orders a user created (RN-08). An order saved without a creator belongs
// to its assigned seller.
function ownedBy(userId: string): Prisma.OrderWhereInput {
  return {
    OR: [{ createdById: userId }, { createdById: null, sellerId: userId }],
  };
}

// The owner rule, the filters and the cursor all apply at once: each is a
// separate condition of the same AND, so none can replace another.
function listConditions(
  userId: string,
  { customerId, status, after }: OrderListCriteria,
): Prisma.OrderWhereInput[] {
  const conditions = [ownedBy(userId)];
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

export class PrismaOrderTrackingRepository implements OrderTrackingRepository {
  constructor(private readonly database: Database) {}

  list(userId: string, criteria: OrderListCriteria) {
    return this.database.order.findMany({
      where: { AND: listConditions(userId, criteria) },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: criteria.take,
      select: {
        id: true,
        status: true,
        createdAt: true,
        totalCents: true,
        erpTotalCents: true,
        erpOrderNumber: true,
        customer: { select: { id: true, erpId: true, name: true } },
      },
    });
  }

  find(userId: string, orderId: string) {
    return this.database.order.findFirst({
      where: { id: orderId, AND: [ownedBy(userId)] },
      select: { id: true },
    });
  }
}
