import { randomUUID } from "node:crypto";

import type { Database } from "../../shared/database/create-database.js";
import { Prisma } from "../../shared/database/generated/client.js";
import { draftRevisionOf } from "./draft-revision.js";
import { lockOrderRow } from "./lock-order-row.js";
import { priceReviewSchema } from "./order-send.schemas.js";
import type { CatalogProduct } from "./orders.schemas.js";
import type {
  EditableState,
  OrderIdentity,
  OrdersRepository,
  Replacement,
  StoredDraft,
} from "./orders.service.js";

type Transaction = Parameters<Parameters<Database["$transaction"]>[0]>[0];

function readOrder(
  transaction: Transaction,
  orderId: string,
): Promise<StoredDraft | null> {
  return transaction.order.findUnique({
    where: { id: orderId },
    select: {
      id: true,
      customerId: true,
      sellerId: true,
      status: true,
      totalCents: true,
      createdAt: true,
      updatedAt: true,
      customer: {
        select: {
          id: true,
          erpId: true,
          name: true,
          sellerId: true,
          status: true,
          creditLimitCents: true,
          receivables: { select: { amountCents: true, status: true } },
        },
      },
      items: {
        orderBy: [{ product: { erpId: "asc" } }, { id: "asc" }],
        select: {
          id: true,
          productId: true,
          quantity: true,
          unitPriceCents: true,
          subtotalCents: true,
          product: {
            select: {
              erpId: true,
              description: true,
              unit: true,
              active: true,
            },
          },
        },
      },
    },
  });
}

// A changed draft drops the previous outcome and invalidates the confirmation.
// Lines still present keep their pending price review.
async function renewSendReview(
  transaction: Transaction,
  orderId: string,
  productIds: string[],
): Promise<void> {
  const { priceReview } = await transaction.order.findUniqueOrThrow({
    where: { id: orderId },
    select: { priceReview: true },
  });
  const items =
    priceReviewSchema
      .nullable()
      .parse(priceReview)
      ?.items.filter((item) => productIds.includes(item.productId)) ?? [];
  await transaction.order.update({
    where: { id: orderId },
    data: {
      sendOutcome: Prisma.DbNull,
      priceReview:
        items.length > 0
          ? { confirmationId: randomUUID(), items }
          : Prisma.DbNull,
    },
  });
}

export class PrismaOrdersRepository implements OrdersRepository {
  constructor(private readonly database: Database) {}

  findCustomer(customerId: string) {
    return this.database.customer.findUnique({
      where: { id: customerId },
      select: { sellerId: true, status: true },
    });
  }

  findOrderIdentity(orderId: string) {
    return this.database.order.findUnique({
      where: { id: orderId },
      select: { sellerId: true, createdById: true, customerId: true },
    });
  }

  async createDraft(order: OrderIdentity & { id: string }): Promise<boolean> {
    try {
      await this.database.order.create({
        // The send key is internal and never leaves the server.
        data: {
          ...order,
          totalCents: 0,
          sendKey: randomUUID(),
          // One write: the order never exists without its initial entry.
          ...(order.createdById
            ? {
                statusHistory: {
                  create: {
                    nextStatus: "DRAFT" as const,
                    actorId: order.createdById,
                    occurredAt: new Date(),
                  },
                },
              }
            : {}),
        },
      });
      return true;
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "P2002") {
        return false;
      }
      throw error;
    }
  }

  listDrafts(customerId: string) {
    return this.database.order.findMany({
      where: { customerId, status: "DRAFT" },
      orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
      select: { id: true, totalCents: true, updatedAt: true },
    });
  }

  // One snapshot, so items, total and receivables agree with each other.
  findDraft(orderId: string): Promise<StoredDraft | null> {
    return this.database.$transaction(
      (transaction) => readOrder(transaction, orderId),
      { isolationLevel: "RepeatableRead" },
    );
  }

  replaceItems(
    orderId: string,
    productIds: string[],
    decide: (state: EditableState) => Replacement,
  ): Promise<StoredDraft | null> {
    return this.database.$transaction(async (transaction) => {
      // Writers of one order, including a change of status, wait for each other.
      await lockOrderRow(transaction, orderId);
      const order = await readOrder(transaction, orderId);
      if (!order) {
        return null;
      }
      const products = await transaction.product.findMany({
        where: { id: { in: productIds } },
        select: { id: true, listPriceCents: true, active: true },
      });
      const { lines, totalCents } = decide({ order, products });

      await transaction.orderItem.deleteMany({
        where: { orderId, productId: { notIn: productIds } },
      });
      const savedIds = new Map(
        order.items.map((item) => [item.productId, item.id]),
      );
      for (const line of lines) {
        const id = savedIds.get(line.productId);
        if (id) {
          await transaction.orderItem.update({
            where: { id },
            data: {
              quantity: line.quantity,
              subtotalCents: line.subtotalCents,
            },
          });
        } else {
          await transaction.orderItem.create({ data: { ...line, orderId } });
        }
      }
      await transaction.order.update({
        where: { id: orderId },
        data: { totalCents },
      });
      const saved = await readOrder(transaction, orderId);
      if (saved && draftRevisionOf(saved) !== draftRevisionOf(order)) {
        await renewSendReview(transaction, orderId, productIds);
      }
      return saved;
    });
  }

  searchActiveProducts(text: string, limit: number): Promise<CatalogProduct[]> {
    const match = { contains: text, mode: "insensitive" as const };
    return this.database.product.findMany({
      where: { active: true, OR: [{ erpId: match }, { description: match }] },
      orderBy: { erpId: "asc" },
      take: limit,
      select: {
        id: true,
        erpId: true,
        description: true,
        unit: true,
        listPriceCents: true,
      },
    });
  }
}
