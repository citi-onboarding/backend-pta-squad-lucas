import type { Database } from "../../shared/database/create-database.js";
import type {
  ContractRecord,
  ContractsRepository,
  NewContractRecord,
} from "./contracts.service.js";

const RECORD_FIELDS = {
  id: true,
  number: true,
  endDate: true,
  noticeDays: true,
  autoRenew: true,
  hasAmendment: true,
  customer: { select: { erpId: true, name: true } },
} as const;

export class PrismaContractsRepository implements ContractsRepository {
  constructor(private readonly database: Database) {}

  async listWithCustomer(): Promise<ContractRecord[]> {
    return this.database.contract.findMany({ select: RECORD_FIELDS });
  }

  async customerExists(customerId: string): Promise<boolean> {
    const customer = await this.database.customer.findUnique({
      where: { id: customerId },
      select: { id: true },
    });
    return customer !== null;
  }

  // The unique number decides a race: the loser gets null, never a second row.
  async create(data: NewContractRecord): Promise<ContractRecord | null> {
    try {
      return await this.database.contract.create({
        data,
        select: RECORD_FIELDS,
      });
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "P2002") {
        return null;
      }
      throw error;
    }
  }
}
