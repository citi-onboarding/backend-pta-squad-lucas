import type { Database } from "../../shared/database/create-database.js";
import type {
  FinanceQueueRow,
  OrderFinanceRepository,
} from "./order-finance.service.js";
import { PrismaOrderSendRepository } from "./order-send.repository.js";
import { storedOutcomeSchema } from "./order-send.schemas.js";

export class PrismaOrderFinanceRepository implements OrderFinanceRepository {
  private readonly orders: PrismaOrderSendRepository;

  constructor(private readonly database: Database) {
    this.orders = new PrismaOrderSendRepository(database);
  }

  read: OrderFinanceRepository["read"] = (orderId) => this.orders.read(orderId);

  // The same row lock and atomic write as a submission.
  change: OrderFinanceRepository["change"] = (orderId, decide) =>
    this.orders.change(orderId, decide);

  async listQueue(): Promise<FinanceQueueRow[]> {
    const rows = await this.database.order.findMany({
      where: {
        status: {
          in: ["AWAITING_FINANCE", "APPROVED", "SENDING", "SEND_ERROR"],
        },
      },
      select: {
        id: true,
        status: true,
        sendClaimedAt: true,
        dispatchedAt: true,
        totalCents: true,
        justification: true,
        sendOutcome: true,
        customer: {
          select: {
            id: true,
            erpId: true,
            name: true,
            seller: { select: { id: true, name: true } },
          },
        },
        seller: { select: { id: true, name: true } },
        // Newest first: the first entry of each kind is the latest one.
        statusHistory: {
          where: {
            nextStatus: { in: ["AWAITING_FINANCE", "APPROVED", "DRAFT"] },
          },
          orderBy: [{ occurredAt: "desc" }, { sequence: "desc" }],
          select: {
            nextStatus: true,
            occurredAt: true,
            actor: { select: { id: true, name: true } },
          },
        },
      },
    });
    return rows.map(
      ({ customer, seller, statusHistory, sendOutcome, ...row }) => {
        const { seller: portfolioSeller, ...customerFields } = customer;
        const outcome = storedOutcomeSchema.safeParse(sendOutcome);
        const latest = (status: string) =>
          statusHistory.find((entry) => entry.nextStatus === status);
        const forwarded = latest("AWAITING_FINANCE");
        const decision = statusHistory.find(
          ({ nextStatus }) =>
            nextStatus === "APPROVED" || nextStatus === "DRAFT",
        )?.nextStatus;
        return {
          ...row,
          latestDecision:
            decision === "APPROVED" || decision === "DRAFT" ? decision : null,
          sendOutcome: outcome.success ? outcome.data : null,
          customer: customerFields,
          seller: seller ?? portfolioSeller,
          forwarded: forwarded
            ? { occurredAt: forwarded.occurredAt, actor: forwarded.actor }
            : null,
        };
      },
    );
  }
}
