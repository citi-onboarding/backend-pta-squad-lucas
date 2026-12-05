import { HttpProblem } from "../../shared/http/problem.js";
import type {
  TrackedOrder,
  TrackedOrderSummary,
} from "./order-tracking.schemas.js";
import type { OrderActor } from "./orders.service.js";

// Every read is limited to the orders of one user.
export interface OrderTrackingRepository {
  list: (userId: string) => Promise<TrackedOrderSummary[]>;
  find: (userId: string, orderId: string) => Promise<TrackedOrder | null>;
}

export class OrderTrackingService {
  constructor(private readonly repository: OrderTrackingRepository) {}

  list(actor: OrderActor): Promise<TrackedOrderSummary[]> {
    return this.repository.list(actor.id);
  }

  // Another user's order answers like a missing one.
  async read(actor: OrderActor, orderId: string): Promise<TrackedOrder> {
    const order = await this.repository.find(actor.id, orderId);
    if (!order) {
      throw new HttpProblem(
        404,
        "Not Found",
        "The requested resource was not found.",
      );
    }
    return order;
  }
}
