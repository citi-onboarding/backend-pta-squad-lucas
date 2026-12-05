import type { Database } from "../../shared/database/create-database.js";
import type {
  ErpReceivableRecord,
  HistoricalReceivableRecord,
  IssuedCustomerSummary,
  IssuedReceivablesRepository,
} from "./issued-receivables.js";

function toUtcDayStart(day: Date): Date {
  return new Date(
    Date.UTC(day.getFullYear(), day.getMonth(), day.getDate(), 0, 0, 0, 0),
  );
}

function toUtcDayEnd(day: Date): Date {
  return new Date(
    Date.UTC(day.getFullYear(), day.getMonth(), day.getDate(), 23, 59, 59, 999),
  );
}

export class PrismaDashboardRepository implements IssuedReceivablesRepository {
  constructor(private readonly database: Database) {}

  async listErpReceivablesInPeriod(
    fromDay: Date,
    toDay: Date,
  ): Promise<ErpReceivableRecord[]> {
    return this.database.receivable.findMany({
      where: {
        issuedAt: {
          gte: toUtcDayStart(fromDay),
          lte: toUtcDayEnd(toDay),
        },
      },
      select: {
        erpId: true,
        amountCents: true,
        issuedAt: true,
        customer: {
          select: {
            erpId: true,
            state: true,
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
  }

  async listHistoricalReceivablesInPeriod(
    fromDay: Date,
    toDay: Date,
  ): Promise<HistoricalReceivableRecord[]> {
    return this.database.historicalReceivable.findMany({
      where: {
        issuedAt: {
          gte: toUtcDayStart(fromDay),
          lte: toUtcDayEnd(toDay),
        },
        status: {
          not: "REVERSED",
        },
      },
      select: {
        titleId: true,
        customerCode: true,
        amountCents: true,
        issuedAt: true,
        status: true,
      },
    });
  }

  async findExistingErpTitleIds(titleIds: number[]): Promise<Set<number>> {
    if (titleIds.length === 0) {
      return new Set();
    }
    const rows = await this.database.receivable.findMany({
      where: {
        erpId: { in: titleIds },
      },
      select: { erpId: true },
    });
    return new Set(rows.map((row) => row.erpId));
  }

  async findCustomersByErpIds(
    erpIds: string[],
  ): Promise<Map<string, IssuedCustomerSummary>> {
    if (erpIds.length === 0) {
      return new Map();
    }
    const rows = await this.database.customer.findMany({
      where: {
        erpId: { in: erpIds },
      },
      select: {
        erpId: true,
        state: true,
        erpSellerName: true,
        seller: {
          select: {
            id: true,
            name: true,
          },
        },
      },
    });
    return new Map(rows.map((customer) => [customer.erpId, customer]));
  }
}
