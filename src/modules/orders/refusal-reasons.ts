import type { RefusalReason } from "./order-send.schemas.js";

const ITEM_FIELD = /^itens(?:\[(\d+)\]|\.(\d+))\.(produto|quantidade)$/;

const OTHER: RefusalReason = { code: "other", productId: null };

// Translates the fields the ERP named into reasons. The ERP's message text is
// never read. `productIds` follows the order of the items that were posted.
export function refusalReasons(
  fields: string[],
  productIds: string[],
): RefusalReason[] {
  const reasons = new Map<string, RefusalReason>();
  for (const field of fields) {
    const reason = reasonOf(field, productIds);
    reasons.set(`${reason.code}:${reason.productId ?? ""}`, reason);
  }
  return reasons.size > 0 ? [...reasons.values()] : [OTHER];
}

function reasonOf(field: string, productIds: string[]): RefusalReason {
  if (field === "cliente") {
    return { code: "customer", productId: null };
  }
  if (field === "itens") {
    return { code: "items", productId: null };
  }
  const match = ITEM_FIELD.exec(field);
  if (!match) {
    return OTHER;
  }
  const productId = productIds[Number(match[1] ?? match[2])];
  if (productId === undefined) {
    return { code: "items", productId: null };
  }
  return {
    code: match[3] === "produto" ? "product" : "quantity",
    productId,
  };
}
