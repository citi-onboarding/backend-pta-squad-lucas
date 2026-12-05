import { createHash } from "node:crypto";

// Opaque revision of the saved order content. Derived from it, so drafts saved
// before this existed need no backfill.
export function draftRevisionOf(order: {
  totalCents: number;
  items: { productId: string; quantity: number; unitPriceCents: number }[];
}): string {
  const lines = order.items
    .map((item) =>
      [item.productId, item.quantity, item.unitPriceCents].join(":"),
    )
    .sort();
  return createHash("sha256")
    .update(JSON.stringify([order.totalCents, lines]))
    .digest("base64url");
}
