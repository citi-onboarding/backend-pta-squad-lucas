import type { MonthlyRevenueDetail } from "./dashboard.schemas.js";
import type { UnifiedIssuedReceivable } from "./issued-receivables.js";

export interface OrderCategoryLine {
  orderNumber: number;
  customerCode: string;
  category: string | null;
  amountCents: number;
}

type CategoryBreakdown = MonthlyRevenueDetail["categoryBreakdown"];

function orderKey(
  order: Pick<OrderCategoryLine, "customerCode" | "orderNumber">,
) {
  return `${order.customerCode}:${String(order.orderNumber)}`;
}

export function summarizeCategories(
  lines: OrderCategoryLine[],
  receivables: UnifiedIssuedReceivable[],
  source: CategoryBreakdown["source"],
): CategoryBreakdown {
  if (lines.length === 0) return { source, coverage: "UNAVAILABLE", items: [] };

  const amounts = new Map<string | null, number>();
  const coveredOrders = new Set<string>();
  for (const line of lines) {
    const normalizedCategory = (line.category ?? "").trim();
    const category = normalizedCategory === "" ? null : normalizedCategory;
    amounts.set(category, (amounts.get(category) ?? 0) + line.amountCents);
    coveredOrders.add(orderKey(line));
  }

  const isPartial =
    amounts.has(null) ||
    receivables.some((title) => !coveredOrders.has(orderKey(title)));

  const items = [...amounts]
    .map(([category, amountCents]) => ({ category, amountCents }))
    .sort((a, b) => {
      const byAmount = b.amountCents - a.amountCents;
      if (byAmount !== 0) return byAmount;
      const left = a.category ?? "";
      const right = b.category ?? "";
      if (left < right) return -1;
      return left > right ? 1 : 0;
    });

  return { source, coverage: isPartial ? "PARTIAL" : "AVAILABLE", items };
}
