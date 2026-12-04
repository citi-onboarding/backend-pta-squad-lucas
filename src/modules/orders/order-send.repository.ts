import type { Database } from "../../shared/database/create-database.js";
import { Prisma } from "../../shared/database/generated/client.js";
import { lockOrderRow } from "./lock-order-row.js";
import {
  priceReviewSchema,
  storedOutcomeSchema,
} from "./order-send.schemas.js";
import type {
  OrderSendRepository,
  SendChange,
  SendState,
} from "./order-send.service.js";

type Transaction = Parameters<Parameters<Database["$transaction"]>[0]>[0];

async function readState(
  transaction: Transaction,
  orderId: string,
): Promise<SendState | null> {
  const order = await transaction.order.findUnique({
    where: { id: orderId },
    select: {
      id: true,
      status: true,
      totalCents: true,
      erpOrderNumber: true,
      erpTotalCents: true,
      erpPriceDiffers: true,
      sendAttempt: true,
      sendClaimedAt: true,
      dispatchedAt: true,
      priceReview: true,
      sendOutcome: true,
      customer: { select: { erpId: true, sellerId: true } },
      items: {
        orderBy: [{ product: { erpId: "asc" } }, { id: "asc" }],
        select: {
          id: true,
          productId: true,
          quantity: true,
          unitPriceCents: true,
          product: { select: { erpId: true } },
        },
      },
      statusHistory: {
        orderBy: [{ occurredAt: "asc" }, { sequence: "asc" }],
        select: {
          previousStatus: true,
          nextStatus: true,
          actorId: true,
          occurredAt: true,
          reason: true,
          reviewedTotalCents: true,
          erpTotalCents: true,
        },
      },
    },
  });
  if (!order) {
    return null;
  }
  return {
    ...order,
    priceReview: priceReviewSchema.nullable().parse(order.priceReview),
    sendOutcome: storedOutcomeSchema.nullable().parse(order.sendOutcome),
  };
}

async function apply(
  transaction: Transaction,
  orderId: string,
  { data, prices = [], history }: SendChange,
): Promise<void> {
  for (const { id, ...price } of prices) {
    await transaction.orderItem.update({ where: { id }, data: price });
  }
  if (data) {
    const { priceReview, sendOutcome, ...fields } = data;
    await transaction.order.update({
      where: { id: orderId },
      data: {
        ...fields,
        ...(priceReview === undefined
          ? {}
          : { priceReview: priceReview ?? Prisma.DbNull }),
        ...(sendOutcome === undefined
          ? {}
          : { sendOutcome: sendOutcome ?? Prisma.DbNull }),
      },
    });
  }
  if (history) {
    await transaction.orderStatusHistory.create({
      data: { ...history, orderId },
    });
  }
}

export class PrismaOrderSendRepository implements OrderSendRepository {
  constructor(private readonly database: Database) {}

  read(orderId: string): Promise<SendState | null> {
    return this.database.$transaction(
      (transaction) => readState(transaction, orderId),
      { isolationLevel: "RepeatableRead" },
    );
  }

  // The same row lock as item replacement. A failure rolls everything back.
  change<T>(
    orderId: string,
    decide: (state: SendState) => { change?: SendChange; value: T },
  ): Promise<{ state: SendState; value: T } | null> {
    return this.database.$transaction(async (transaction) => {
      await lockOrderRow(transaction, orderId);
      const before = await readState(transaction, orderId);
      if (!before) {
        return null;
      }
      const { change, value } = decide(before);
      if (!change) {
        return { state: before, value };
      }
      await apply(transaction, orderId, change);
      const state = await readState(transaction, orderId);
      return state ? { state, value } : null;
    });
  }
}
