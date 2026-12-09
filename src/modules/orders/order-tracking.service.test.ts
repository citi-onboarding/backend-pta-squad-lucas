import { describe, expect, it, vi } from "vitest";

import {
  orderTrackingQuerySchema,
  trackedOrderSummarySchema,
} from "./order-tracking.schemas.js";
import {
  OrderTrackingService,
  type OrderTrackingRepository,
} from "./order-tracking.service.js";

describe("OrderTrackingService & schemas (S3-08)", () => {
  it("accepts optional sellerId UUID in orderTrackingQuerySchema and forwards it to the repository", async () => {
    const sellerId = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
    const parsed = orderTrackingQuerySchema.parse({ sellerId });
    const list = vi.fn().mockResolvedValue([]);
    const repository: OrderTrackingRepository = {
      list,
      find: vi.fn().mockResolvedValue(null),
    };
    const service = new OrderTrackingService(repository);

    await service.list({ id: "manager-1", role: "MANAGER" }, parsed);

    expect(list).toHaveBeenCalledWith(
      { id: "manager-1", role: "MANAGER" },
      expect.objectContaining({ sellerId }),
    );
  });

  it("includes seller { id, name } | null in trackedOrderSummarySchema", () => {
    const valid = trackedOrderSummarySchema.parse({
      id: "7c9e6679-7425-40de-944b-e07fc1f90ae7",
      status: "DRAFT",
      createdAt: "2026-12-01T12:00:00.000Z",
      customer: {
        id: "11111111-1111-4111-8111-111111111111",
        erpId: "C0001",
        name: "Cliente A",
      },
      seller: {
        id: "22222222-2222-4222-8222-222222222222",
        name: "Patrícia Lins",
      },
      totalCents: 100_000,
      erpOrderNumber: null,
    });

    expect((valid as { seller?: unknown }).seller).toEqual({
      id: "22222222-2222-4222-8222-222222222222",
      name: "Patrícia Lins",
    });
  });
});
