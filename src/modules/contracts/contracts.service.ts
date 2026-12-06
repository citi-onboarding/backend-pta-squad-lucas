import {
  formatDay,
  noticeDeadline,
  parseDay,
  recifeDay,
  storedDay,
  toStoredDay,
  wholeDaysBetween,
} from "../../shared/contracts/contract-days.js";
import { HttpProblem } from "../../shared/http/problem.js";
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

// A validated registration, with calendar days as YYYY-MM-DD.
export interface NewContract {
  number: string;
  customerId: string;
  startDate: string;
  endDate: string;
  noticeDays: number;
  autoRenew: boolean;
  hasAmendment: boolean;
  paymentTerms: string;
  minVolumeCents: number;
}

// What is stored: the same values with the days at UTC midnight.
export interface NewContractRecord extends Omit<
  NewContract,
  "startDate" | "endDate"
> {
  startDate: Date;
  endDate: Date;
}

export interface ContractsRepository {
  listWithCustomer: () => Promise<ContractRecord[]>;
  customerExists: (customerId: string) => Promise<boolean>;
  // Null when a contract with the same number is already stored.
  create: (data: NewContractRecord) => Promise<ContractRecord | null>;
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
  create: (contract: NewContract) => Promise<ContractListItem>;
}

export interface ContractsServiceDependencies {
  repository: ContractsRepository;
  now: () => Date;
}

// One stored contract as the list and the registration answer it: the notice
// deadline (RN-11) and the status for the given Recife day (ADR-0007).
function toListItem(record: ContractRecord, today: Date): ContractListItem {
  const endDate = storedDay(record.endDate);
  const deadline = noticeDeadline(endDate, record.noticeDays);
  return {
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
}

export function createContractsService(
  dependencies: ContractsServiceDependencies,
): ContractsService {
  const { repository, now } = dependencies;

  return {
    async list() {
      const today = recifeDay(now());
      const records = await repository.listWithCustomer();
      const entries = records.map((record) => toListItem(record, today));
      return entries.sort(
        (a, b) =>
          compare(a.noticeDeadline, b.noticeDeadline) ||
          compare(a.number, b.number),
      );
    },

    async create(contract) {
      if (!(await repository.customerExists(contract.customerId))) {
        throw new HttpProblem(404, "Not Found", "Customer not found.");
      }
      const record = await repository.create({
        ...contract,
        startDate: toStoredDay(parseDay(contract.startDate)),
        endDate: toStoredDay(parseDay(contract.endDate)),
      });
      if (record === null) {
        throw new HttpProblem(
          409,
          "Conflict",
          "A contract with this number already exists.",
        );
      }
      return toListItem(record, recifeDay(now()));
    },
  };
}

function compare(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}
