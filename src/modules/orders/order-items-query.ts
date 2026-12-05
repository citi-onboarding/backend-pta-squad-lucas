import type { Prisma } from "../../shared/database/generated/client.js";

// How the items of an order are read wherever they are shown: by product code,
// then item ID, with the fields of the item contract.
export const orderItemsQuery = {
  orderBy: [{ product: { erpId: "asc" } }, { id: "asc" }],
  select: {
    id: true,
    productId: true,
    quantity: true,
    unitPriceCents: true,
    subtotalCents: true,
    product: {
      select: { erpId: true, description: true, unit: true, active: true },
    },
  },
} satisfies Prisma.Order$itemsArgs;
