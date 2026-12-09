import { HttpProblem } from "../../shared/http/problem.js";
import type { RequestIdentity } from "../../shared/http/request-identity.js";
import type {
  ChurnContact,
  ChurnRiskList,
  ChurnRiskQuery,
} from "./churn-risk.schemas.js";

type Reader = Pick<RequestIdentity, "id" | "role">;
interface MutationTarget {
  customerCode: string;
  sellerId: string | null;
}
type RiskItem = ChurnRiskList["items"][number];

export interface ChurnRiskRepository {
  list(sellerId: string | null, day: string): Promise<RiskItem[]>;
  record(
    target: MutationTarget,
    recordedById: string,
    now: Date,
  ): Promise<ChurnContact | null>;
  undo(target: MutationTarget): Promise<boolean>;
}

const calendar = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "America/Recife",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function sellerScope(reader: Reader) {
  if (reader.role === "SELLER") return reader.id;
  if (reader.role === "MANAGER" || reader.role === "FINANCE") return null;
  throw new HttpProblem(
    403,
    "Forbidden",
    "This role cannot access churn risk.",
  );
}

function notFound() {
  return new HttpProblem(
    404,
    "Not Found",
    "The requested resource was not found.",
  );
}

export class ChurnRiskService {
  constructor(
    private readonly repository: ChurnRiskRepository,
    private readonly now: () => Date,
  ) {}

  async list(reader: Reader, filters: ChurnRiskQuery): Promise<ChurnRiskList> {
    const scoped = await this.repository.list(
      sellerScope(reader),
      calendar.format(this.now()),
    );
    const sellers = new Map<string, NonNullable<RiskItem["seller"]>>();
    const segments = new Set<string>();
    let calculatedAt: string | null = null;
    for (const item of scoped) {
      if (item.seller) sellers.set(item.seller.id, item.seller);
      segments.add(item.segment);
      if (calculatedAt === null || item.calculatedAt > calculatedAt)
        calculatedAt = item.calculatedAt;
    }
    return {
      items: scoped.filter(
        (item) =>
          (!filters.sellerId || item.seller?.id === filters.sellerId) &&
          (!filters.segment || item.segment === filters.segment),
      ),
      sellers: [...sellers.values()].sort((a, b) =>
        a.name.localeCompare(b.name, "pt-BR"),
      ),
      segments: [...segments].sort((a, b) => a.localeCompare(b, "pt-BR")),
      calculatedAt,
    };
  }

  async record(reader: Reader, customerCode: string) {
    const contact = await this.repository.record(
      { customerCode, sellerId: sellerScope(reader) },
      reader.id,
      this.now(),
    );
    if (!contact) throw notFound();
    return contact;
  }

  async undo(reader: Reader, customerCode: string) {
    const found = await this.repository.undo({
      customerCode,
      sellerId: sellerScope(reader),
    });
    if (!found) throw notFound();
  }
}
