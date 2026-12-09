import type { Database } from "../../shared/database/create-database.js";
import type {
  ChurnRiskCounts,
  DashboardRepository,
  UnpaidReceivableSummaryRecord,
} from "./dashboard.service.js";
import type {
  ErpReceivableRecord,
  HistoricalReceivableRecord,
  IssuedCustomerSummary,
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

export class PrismaDashboardRepository implements DashboardRepository {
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

  async listUnpaidReceivables(): Promise<UnpaidReceivableSummaryRecord[]> {
    return this.database.receivable.findMany({
      where: { paidAt: null },
      select: {
        customerId: true,
        amountCents: true,
        dueDate: true,
      },
    });
  }

  // Same scope as the churn risk list: only risks of customers in the portal.
  async countChurnRiskByBand(): Promise<ChurnRiskCounts> {
    const [row] = await this.database.$queryRaw<
      { highCount: number; mediumCount: number }[]
    >`
      SELECT COUNT(*) FILTER (WHERE r.band = 'HIGH')::int AS "highCount",
             COUNT(*) FILTER (WHERE r.band = 'MEDIUM')::int AS "mediumCount"
      FROM churn_risks r
      JOIN customers c ON c.erp_id = r.customer_code
    `;
    return {
      highCount: row?.highCount ?? 0,
      mediumCount: row?.mediumCount ?? 0,
    };
  }
}
