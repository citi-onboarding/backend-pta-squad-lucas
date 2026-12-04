import { getAvailableCreditCents } from "../../shared/credit/available-credit.js";
import type { CreditReceivable } from "../../shared/credit/available-credit.js";
import type { ErpClient } from "../../shared/erp/erp-client.js";
import { HttpProblem } from "../../shared/http/problem.js";
import type { RequestIdentity } from "../../shared/http/request-identity.js";
import { createCreditCheck, evaluateCredit } from "./credit-check.js";
import { draftRevisionOf } from "./draft-revision.js";
import type { CustomerStatus } from "./credit-check.js";
import { MAX_STORED_INTEGER } from "./orders.schemas.js";
import type {
  CatalogProduct,
  CreditCheck,
  CreditSource,
  DraftItemInput,
  DraftOrder,
  DraftSummary,
} from "./orders.schemas.js";

export interface CustomerAccess {
  sellerId: string | null;
  status: string;
}

// The authenticated user. A manager reaches every customer and draft; a seller
// reaches every draft of the customers in their current portfolio.
export type OrderActor = Pick<RequestIdentity, "id" | "role">;

export interface OrderIdentity {
  sellerId: string | null;
  createdById: string | null;
  customerId: string;
}

export interface OrderAccess {
  status: string;
  customer: { sellerId: string | null };
}

export interface StoredDraft extends OrderAccess {
  id: string;
  sellerId: string | null;
  customerId: string;
  totalCents: number;
  createdAt: Date;
  updatedAt: Date;
  customer: {
    id: string;
    erpId: string;
    name: string;
    sellerId: string | null;
    status: CustomerStatus;
    creditLimitCents: number;
    receivables: CreditReceivable[];
  };
  items: DraftOrder["items"];
}

export interface EditableState {
  order: OrderAccess & {
    items: { productId: string; unitPriceCents: number }[];
  };
  products: { id: string; listPriceCents: number; active: boolean }[];
}

export interface DraftLine {
  productId: string;
  quantity: number;
  unitPriceCents: number;
  subtotalCents: number;
}

export interface Replacement {
  lines: DraftLine[];
  totalCents: number;
}

export interface OrdersRepository {
  findCustomer: (customerId: string) => Promise<CustomerAccess | null>;
  findOrderIdentity: (orderId: string) => Promise<OrderIdentity | null>;
  // Answers false when the order ID is already taken.
  createDraft: (order: OrderIdentity & { id: string }) => Promise<boolean>;
  listDrafts: (
    customerId: string,
  ) => Promise<{ id: string; totalCents: number; updatedAt: Date }[]>;
  findDraft: (orderId: string) => Promise<StoredDraft | null>;
  // Runs "decide" while the order row is locked. An error thrown by it leaves
  // the order unchanged. Answers null when the order does not exist.
  replaceItems: (
    orderId: string,
    productIds: string[],
    decide: (state: EditableState) => Replacement,
  ) => Promise<StoredDraft | null>;
  searchActiveProducts: (
    text: string,
    limit: number,
  ) => Promise<CatalogProduct[]>;
}

const PRODUCT_SEARCH_LIMIT = 20;

function notFound() {
  return new HttpProblem(
    404,
    "Not Found",
    "The requested resource was not found.",
  );
}

function domainProblem(
  status: 400 | 409,
  identifier: string,
  detail: string,
): HttpProblem {
  return new HttpProblem(
    status,
    status === 400 ? "Bad Request" : "Conflict",
    detail,
    `urn:distrilux:problem:${identifier}`,
  );
}

// Access is decided before the status, so a denied seller learns nothing.
function assertEditable(order: OrderAccess, actor: OrderActor): void {
  if (actor.role !== "MANAGER" && order.customer.sellerId !== actor.id) {
    throw notFound();
  }
  if (order.status !== "DRAFT") {
    throw domainProblem(
      409,
      "order-not-editable",
      "The order is no longer a draft.",
    );
  }
}

function toDraftOrder(order: StoredDraft): DraftOrder {
  const { customer } = order;
  const availableCreditCents = getAvailableCreditCents(
    customer.creditLimitCents,
    customer.receivables,
  );
  return {
    id: order.id,
    customerId: order.customerId,
    sellerId: order.sellerId,
    status: "DRAFT",
    draftRevision: draftRevisionOf(order),
    totalCents: order.totalCents,
    createdAt: order.createdAt.toISOString(),
    updatedAt: order.updatedAt.toISOString(),
    customer: { id: customer.id, erpId: customer.erpId, name: customer.name },
    availableCreditCents,
    creditDecision: evaluateCredit({
      customerStatus: customer.status,
      totalCents: order.totalCents,
      availableCreditCents,
    }),
    items: order.items,
  };
}

function requireStoredAmount(cents: number): number {
  if (cents < -MAX_STORED_INTEGER - 1 || cents > MAX_STORED_INTEGER) {
    throw domainProblem(
      400,
      "draft-amount-out-of-range",
      "The draft amount is outside the supported range.",
    );
  }
  return cents;
}

function priceReplacement(
  items: DraftItemInput[],
  state: EditableState,
): Replacement {
  const products = new Map(
    state.products.map((product) => [product.id, product]),
  );
  const savedPrices = new Map(
    state.order.items.map((item) => [item.productId, item.unitPriceCents]),
  );
  let totalCents = 0;
  const lines = items.map(({ productId, quantity }) => {
    const product = products.get(productId);
    if (!product?.active) {
      throw domainProblem(
        400,
        "invalid-draft-product",
        "Every product must exist and be active.",
      );
    }
    const unitPriceCents = savedPrices.get(productId) ?? product.listPriceCents;
    const subtotalCents = requireStoredAmount(quantity * unitPriceCents);
    totalCents += subtotalCents;
    return { productId, quantity, unitPriceCents, subtotalCents };
  });
  return { lines, totalCents: requireStoredAmount(totalCents) };
}

export class OrdersService {
  constructor(
    private readonly repository: OrdersRepository,
    erp: ErpClient,
  ) {
    this.checkCredit = createCreditCheck(erp);
  }

  readonly checkCredit: ReturnType<typeof createCreditCheck>;

  async createDraft(
    actor: OrderActor,
    draftId: string,
    customerId: string,
  ): Promise<"created" | "replayed"> {
    const customer = await this.requireAccessibleCustomer(actor, customerId);
    if (await this.isReplay(actor.id, draftId, customerId)) {
      return "replayed";
    }
    if (customer.status !== "ACTIVE") {
      throw domainProblem(
        409,
        "customer-not-active",
        "The customer is not active.",
      );
    }
    const created = await this.repository.createDraft({
      id: draftId,
      sellerId: actor.role === "MANAGER" ? customer.sellerId : actor.id,
      createdById: actor.id,
      customerId,
    });
    if (created) {
      return "created";
    }
    // Another request took the ID first: apply the same rules to its order.
    await this.requireAccessibleCustomer(actor, customerId);
    if (await this.isReplay(actor.id, draftId, customerId)) {
      return "replayed";
    }
    throw this.draftIdConflict();
  }

  async listDrafts(
    actor: OrderActor,
    customerId: string,
  ): Promise<DraftSummary[]> {
    await this.requireAccessibleCustomer(actor, customerId);
    const orders = await this.repository.listDrafts(customerId);
    return orders.map((order) => ({
      id: order.id,
      customerId,
      status: "DRAFT",
      totalCents: order.totalCents,
      updatedAt: order.updatedAt.toISOString(),
    }));
  }

  async readDraft(actor: OrderActor, orderId: string): Promise<DraftOrder> {
    return toDraftOrder(await this.requireEditableDraft(actor, orderId));
  }

  // Access is verified before either source is consulted.
  async checkDraftCredit(
    actor: OrderActor,
    orderId: string,
    source: CreditSource,
  ): Promise<CreditCheck> {
    const { totalCents, customer } = await this.requireEditableDraft(
      actor,
      orderId,
    );
    return this.checkCredit(
      { customerErpId: customer.erpId, totalCents, customer },
      source,
    );
  }

  private async requireEditableDraft(
    actor: OrderActor,
    orderId: string,
  ): Promise<StoredDraft> {
    const order = await this.repository.findDraft(orderId);
    if (!order) {
      throw notFound();
    }
    assertEditable(order, actor);
    return order;
  }

  async replaceItems(
    actor: OrderActor,
    orderId: string,
    items: DraftItemInput[],
  ): Promise<DraftOrder> {
    const order = await this.repository.replaceItems(
      orderId,
      items.map((item) => item.productId),
      (state) => {
        assertEditable(state.order, actor);
        return priceReplacement(items, state);
      },
    );
    if (!order) {
      throw notFound();
    }
    return toDraftOrder(order);
  }

  async searchProducts(text: string): Promise<CatalogProduct[]> {
    return text === ""
      ? []
      : this.repository.searchActiveProducts(text, PRODUCT_SEARCH_LIMIT);
  }

  private async requireAccessibleCustomer(
    actor: OrderActor,
    customerId: string,
  ) {
    const customer = await this.repository.findCustomer(customerId);
    if (
      !customer ||
      (actor.role !== "MANAGER" && customer.sellerId !== actor.id)
    ) {
      throw notFound();
    }
    return customer;
  }

  // True when this exact attempt already created the order; an ID used by any
  // other attempt is a conflict that discloses nothing about that order.
  private async isReplay(
    actorId: string,
    draftId: string,
    customerId: string,
  ): Promise<boolean> {
    const existing = await this.repository.findOrderIdentity(draftId);
    if (!existing) {
      return false;
    }
    // Orders saved without a creator were created by their seller.
    const creatorId = existing.createdById ?? existing.sellerId;
    if (creatorId !== actorId || existing.customerId !== customerId) {
      throw this.draftIdConflict();
    }
    return true;
  }

  private draftIdConflict() {
    return domainProblem(
      409,
      "draft-id-conflict",
      "The draft ID is already in use.",
    );
  }
}
