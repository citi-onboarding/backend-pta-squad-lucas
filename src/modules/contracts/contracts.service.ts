import {
  formatDay,
  noticeDeadline,
  recifeDay,
  storedDay,
  wholeDaysBetween,
} from "../../shared/contracts/contract-days.js";
import { getContractStatus } from "./contract-status.js";
import type { ContractStatusKind } from "./contracts.schemas.js";

export interface ContractRecord {
  id: string;
  number: string;
  endDate: Date;
  noticeDays: number;
  autoRenew: boolean;
  hasAmendment: boolean;
  customer: { erpId: string; name: string };
}

export interface ContractsRepository {
  listWithCustomer: () => Promise<ContractRecord[]>;
}

export interface ContractListItem {
  id: string;
  number: string;
  customer: { code: string; name: string };
  endDate: string;
  noticeDays: number;
  noticeDeadline: string;
  autoRenew: boolean;
  hasAmendment: boolean;
  status: { kind: ContractStatusKind };
  daysUntilDeadline: number;
}

export interface ContractsService {
  list: () => Promise<ContractListItem[]>;
}

export interface ContractsServiceDependencies {
  repository: ContractsRepository;
  now: () => Date;
}

export function createContractsService(
  dependencies: ContractsServiceDependencies,
): ContractsService {
  const { repository, now } = dependencies;

  return {
    async list() {
      const today = recifeDay(now());
      const records = await repository.listWithCustomer();
      const entries = records.map((record) => {
        const endDate = storedDay(record.endDate);
        const deadline = noticeDeadline(endDate, record.noticeDays);
        const item: ContractListItem = {
          id: record.id,
          number: record.number,
          customer: { code: record.customer.erpId, name: record.customer.name },
          endDate: formatDay(endDate),
          noticeDays: record.noticeDays,
          noticeDeadline: formatDay(deadline),
          autoRenew: record.autoRenew,
          hasAmendment: record.hasAmendment,
          status: {
            kind: getContractStatus(endDate, record.noticeDays, today).kind,
          },
          daysUntilDeadline: wholeDaysBetween(today, deadline),
        };
        return item;
      });
      return entries.sort(
        (a, b) =>
          compare(a.noticeDeadline, b.noticeDeadline) ||
          compare(a.number, b.number),
      );
    },
  };
}

function compare(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}
