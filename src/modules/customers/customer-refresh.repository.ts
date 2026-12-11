import type { Database } from "../../shared/database/create-database.js";
import {
  lockCustomerPortfolio,
  reconcileCustomerPortfolio,
} from "../../shared/database/customer-portfolio.js";
import type {
  CustomerRefreshRepository,
  RefreshedCustomer,
  RefreshSaveOutcome,
} from "./customer-refresh.service.js";

// One customer and its receivables: a handful of rows, well inside a few seconds.
const REFRESH_TRANSACTION_TIMEOUT_MS = 15_000;

export class PrismaCustomerRefreshRepository implements CustomerRefreshRepository {
  constructor(private readonly database: Database) {}

  saveRefresh(
    customerId: string,
    { customer, receivables }: RefreshedCustomer,
    readStartedAt: Date,
  ): Promise<RefreshSaveOutcome> {
    return this.database.$transaction(
      async (transaction) => {
        // The synchronization takes the same lock, so the read time checked
        // here cannot change before this transaction ends.
        await lockCustomerPortfolio(transaction);
        const stored = await transaction.customer.findUniqueOrThrow({
          where: { id: customerId },
          select: { erpRefreshedAt: true },
        });
        if (stored.erpRefreshedAt && stored.erpRefreshedAt > readStartedAt) {
          return "kept-newer";
        }
        await transaction.customer.update({
          where: { id: customerId },
          data: {
            name: customer.name,
            cnpj: customer.cnpj,
            city: customer.city,
            state: customer.state,
            segment: customer.segment,
            status: customer.status,
            creditLimitCents: customer.creditLimitCents,
            erpSellerName: customer.erpSellerName,
            erpRefreshedAt: readStartedAt,
          },
        });
        for (const receivable of receivables) {
          const fields = {
            erpOrderNumber: receivable.erpOrderNumber,
            installment: receivable.installment,
            amountCents: receivable.amountCents,
            issuedAt: receivable.issuedAt,
            dueDate: receivable.dueDate,
            paidAt: receivable.paidAt,
            status: receivable.status,
            customerId,
          };
          await transaction.receivable.upsert({
            where: { erpId: receivable.erpId },
            create: { erpId: receivable.erpId, ...fields },
            update: fields,
          });
        }
        // The ERP seller may have changed: link the customer to the account of
        // its seller name now, as the synchronization would.
        await reconcileCustomerPortfolio(transaction, customer.erpSellerName);
        return "written" as const;
      },
      { timeout: REFRESH_TRANSACTION_TIMEOUT_MS },
    );
  }
}
