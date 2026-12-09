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

  async listAwaiting(): Promise<FinanceQueueRow[]> {
    const rows = await this.database.order.findMany({
      where: { status: "AWAITING_FINANCE" },
      select: {
        id: true,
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
        statusHistory: {
          where: { nextStatus: "AWAITING_FINANCE" },
          orderBy: [{ occurredAt: "desc" }, { sequence: "desc" }],
          take: 1,
          select: {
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
        return {
          ...row,
          sendOutcome: outcome.success ? outcome.data : null,
          customer: customerFields,
          seller: seller ?? portfolioSeller,
          forwarded: statusHistory[0] ?? null,
        };
      },
    );
  }
}
