import type { Database } from "../../shared/database/create-database.js";
import type {
  ContractRecord,
  ContractsRepository,
} from "./contracts.service.js";

export class PrismaContractsRepository implements ContractsRepository {
  constructor(private readonly database: Database) {}

  async listWithCustomer(): Promise<ContractRecord[]> {
    const contracts = await this.database.contract.findMany({
      select: {
        id: true,
        number: true,
        endDate: true,
        noticeDays: true,
        autoRenew: true,
        hasAmendment: true,
        customer: { select: { erpId: true, name: true } },
      },
    });
    return contracts;
  }
}
