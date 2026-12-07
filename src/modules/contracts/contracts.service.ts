import { format, subDays } from "date-fns";

import { getContractStatus } from "./contract-status.js";
import { recifeDay, storedDay, wholeDaysBetween } from "./contract-dates.js";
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

const DAY_FORMAT = "yyyy-MM-dd";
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
        const deadline = subDays(endDate, record.noticeDays);
        const item: ContractListItem = {
          id: record.id,
          number: record.number,
          customer: { code: record.customer.erpId, name: record.customer.name },
          endDate: format(endDate, DAY_FORMAT),
          noticeDays: record.noticeDays,
          noticeDeadline: format(deadline, DAY_FORMAT),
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
