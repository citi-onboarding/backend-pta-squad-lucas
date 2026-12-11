import type { ErpClient } from "../../shared/erp/erp-client.js";
import { ErpError } from "../../shared/erp/erp-error.js";
import {
  customerFromErp,
  receivableFromErp,
} from "../../shared/erp/erp-records.js";
import type {
  ErpCustomerFields,
  ErpReceivableFields,
} from "../../shared/erp/erp-records.js";
import {
  erpCustomerSchema,
  erpPageSchema,
  erpReceivableSchema,
} from "../../shared/erp/erp-schemas.js";
import { HttpProblem } from "../../shared/http/problem.js";
import type { CustomerCard } from "./customers.schemas.js";
import type { CustomerReader, CustomersService } from "./customers.service.js";

// One customer and every receivable of it, as read from the ERP.
export interface RefreshedCustomer {
  customer: ErpCustomerFields;
  receivables: ErpReceivableFields[];
}

// "kept-newer": the stored data was read after this refresh started reading,
// so nothing was written.
export type RefreshSaveOutcome = "written" | "kept-newer";

export interface CustomerRefreshRepository {
  // One transaction: the customer and its receivables, or nothing.
  saveRefresh: (
    customerId: string,
    data: RefreshedCustomer,
    readStartedAt: Date,
  ) => Promise<RefreshSaveOutcome>;
}

export interface RefreshLogger {
  info(fields: Record<string, unknown>, message: string): void;
  warn(fields: Record<string, unknown>, message: string): void;
}

export interface CustomerRefreshDependencies {
  // The card applies the role, the portfolio and the 404 (RN-08).
  cards: Pick<CustomersService, "readCard">;
  erp: Pick<ErpClient, "erpGet">;
  repository: CustomerRefreshRepository;
  now: () => Date;
  logger: RefreshLogger;
}

// The documented maximum page size of the ERP.
const PAGE_SIZE = 50;
// 1,000 receivables: far above any customer today, and a bound on the quota
// one refresh can spend.
const MAX_PAGES = 20;

// Strict, unlike the synchronization: one invalid receivable rejects the read,
// because a partial set would show a wrong available credit.
const receivablePageSchema = erpPageSchema(erpReceivableSchema);

// The ERP answered with a valid body that still cannot be this customer's data.
class UnusableErpData extends Error {
  constructor(readonly reason: string) {
    super(`Unusable ERP data: ${reason}`);
    this.name = "UnusableErpData";
  }
}

function unavailable(): HttpProblem {
  return new HttpProblem(
    503,
    "Service Unavailable",
    "The ERP is unavailable. Try again later.",
  );
}

function badGateway(): HttpProblem {
  return new HttpProblem(
    502,
    "Bad Gateway",
    "The ERP returned data that could not be used.",
  );
}

// Retrying later can help: no answer, a rate limit or a server error.
function isUnavailable(error: ErpError): boolean {
  if (error.kind === "timeout" || error.kind === "network") return true;
  if (error.kind !== "http" || error.status === undefined) return false;
  return error.status === 429 || error.status >= 500;
}

export class CustomerRefreshService {
  // Refreshes in progress in this instance, by customer ID (RN-15).
  private readonly inProgress = new Map<string, Promise<void>>();

  constructor(private readonly dependencies: CustomerRefreshDependencies) {}

  // A second refresh of the same customer joins the one in progress, then reads
  // its own card, since the card depends on the caller's role.
  async refresh(
    reader: CustomerReader,
    customerId: string,
  ): Promise<CustomerCard> {
    const { cards } = this.dependencies;
    const { erpId } = await cards.readCard(reader, customerId);
    let pending = this.inProgress.get(customerId);
    if (pending === undefined) {
      pending = this.run(customerId, erpId).finally(() => {
        this.inProgress.delete(customerId);
      });
      this.inProgress.set(customerId, pending);
    }
    await pending;
    return cards.readCard(reader, customerId);
  }

  private async run(customerId: string, erpId: string): Promise<void> {
    const { repository, now, logger } = this.dependencies;
    const startedAt = now();
    let data: RefreshedCustomer;
    try {
      data = await this.read(erpId);
    } catch (error) {
      throw this.failure(error, customerId, startedAt);
    }
    const outcome = await repository.saveRefresh(customerId, data, startedAt);
    logger.info(
      {
        customerId,
        outcome,
        durationMs: now().getTime() - startedAt.getTime(),
      },
      "Customer refreshed from the ERP",
    );
  }

  // Everything is read and checked before anything is written.
  private async read(erpId: string): Promise<RefreshedCustomer> {
    const { erp } = this.dependencies;
    const code = encodeURIComponent(erpId);
    const customer = await erp.erpGet(
      `/v1/clientes/${code}`,
      erpCustomerSchema,
    );
    if (customer.codigo !== erpId) {
      throw new UnusableErpData("customer-code");
    }
    const receivables: ErpReceivableFields[] = [];
    let totalPages = 1;
    for (let page = 1; page <= totalPages; page += 1) {
      const list = await erp.erpGet(
        `/v1/titulos?cliente=${code}&pagina=${String(page)}&tamanho=${String(PAGE_SIZE)}`,
        receivablePageSchema,
      );
      if (page === 1) {
        // The first page fixes the total; later pages cannot move it.
        if (list.totalPaginas > MAX_PAGES) {
          throw new UnusableErpData("page-limit");
        }
        totalPages = list.totalPaginas;
      }
      if (list.dados.length === 0) break;
      for (const record of list.dados) {
        // The filter is checked on every record, so another customer's
        // receivable can never be attached to this one.
        if (record.cliente !== erpId) {
          throw new UnusableErpData("receivable-customer");
        }
        receivables.push(receivableFromErp(record));
      }
    }
    return { customer: customerFromErp(customer), receivables };
  }

  // Maps an ERP failure to a safe answer and logs it without ERP values. Any
  // other error goes on to the global handler.
  private failure(
    error: unknown,
    customerId: string,
    startedAt: Date,
  ): unknown {
    const { now, logger } = this.dependencies;
    let problem: HttpProblem;
    let fields: Record<string, unknown>;
    if (error instanceof ErpError) {
      const retryable = isUnavailable(error);
      problem = retryable ? unavailable() : badGateway();
      fields = {
        outcome: retryable ? "erp-unavailable" : "erp-unusable",
        errorKind: error.kind,
        ...(error.status === undefined ? {} : { status: error.status }),
      };
    } else if (error instanceof UnusableErpData) {
      problem = badGateway();
      fields = { outcome: "erp-unusable", errorKind: error.reason };
    } else {
      return error;
    }
    logger.warn(
      {
        customerId,
        ...fields,
        durationMs: now().getTime() - startedAt.getTime(),
      },
      "Customer refresh from the ERP failed",
    );
    return problem;
  }
}
