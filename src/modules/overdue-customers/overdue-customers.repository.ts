import type { Database } from "../../shared/database/create-database.js";
import type {
  OverdueCustomersRepository,
  UnpaidReceivableRecord,
} from "./overdue-customers.service.js";

export class PrismaOverdueCustomersRepository implements OverdueCustomersRepository {
  constructor(private readonly database: Database) {}

  async listUnpaidReceivables(): Promise<UnpaidReceivableRecord[]> {
    const rows = await this.database.receivable.findMany({
      where: { paidAt: null },
      select: {
        erpId: true,
        installment: true,
        amountCents: true,
        dueDate: true,
        customer: {
          select: {
            id: true,
            erpId: true,
            name: true,
            erpSellerName: true,
            seller: {
              select: {
                id: true,
                name: true,
              },
            },
          },
        },
      },
    });
    return rows;
  }

  async findSellersByErpName(
    erpNames: string[],
  ): Promise<Map<string, { id: string; name: string }>> {
    if (erpNames.length === 0) {
      return new Map();
    }
    const users = await this.database.user.findMany({
      where: { erpSellerName: { in: erpNames } },
      select: { id: true, name: true, erpSellerName: true },
    });
    const map = new Map<string, { id: string; name: string }>();
    for (const user of users) {
      if (user.erpSellerName) {
        map.set(user.erpSellerName, { id: user.id, name: user.name });
      }
    }
    return map;
  }
}
