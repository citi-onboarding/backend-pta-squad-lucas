import type { Database } from "../../shared/database/create-database.js";
import type { OrderTrackingRepository } from "./order-tracking.service.js";

// The orders a user created (RN-08). An order saved without a creator belongs
// to its assigned seller.
function ownedBy(userId: string) {
  return {
    OR: [{ createdById: userId }, { createdById: null, sellerId: userId }],
  };
}

export class PrismaOrderTrackingRepository implements OrderTrackingRepository {
  constructor(private readonly database: Database) {}

  list(userId: string) {
    return this.database.order.findMany({
      where: ownedBy(userId),
      select: { id: true },
    });
  }

  find(userId: string, orderId: string) {
    return this.database.order.findFirst({
      where: { id: orderId, ...ownedBy(userId) },
      select: { id: true },
    });
  }
}
