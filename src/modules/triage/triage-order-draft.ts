// Pure text rules for the order draft proposal: they turn text copied from a
// document into numbers and comparable words, and never presume a value.

import { z } from "zod";

import {
  getAvailableCreditCents,
  type CreditReceivable,
} from "../../shared/credit/available-credit.js";

const LARGEST_STORED_INTEGER = 2147483647;

// The one text normalization of the module: compatibility forms ("²" becomes
// "2"), no accents, lower case. Words and units are compared through it.
function foldText(text: string): string {
  return text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
}

// A stored due date is its UTC day; "today" is the day in America/Recife
// (ADR-0007). Both are YYYY-MM-DD, which compare correctly as text.
function calendarDate(stored: Date): string {
  return stored.toISOString().slice(0, 10);
}

function byErpId(a: { erpId: string }, b: { erpId: string }): number {
  return a.erpId < b.erpId ? -1 : a.erpId > b.erpId ? 1 : 0;
}

const GROUPED_INTEGER = /^\d{1,3}(?:\.\d{3})+$/;
const PLAIN_INTEGER = /^\d+$/;
const PRICE_PATTERN =
  /^(?:R\$\s*)?(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2})|\.(\d{2}))?$/;

export function readQuantity(text: string): number | null {
  const written = text.trim();
  if (!GROUPED_INTEGER.test(written) && !PLAIN_INTEGER.test(written)) {
    return null;
  }
  const quantity = Number(written.replaceAll(".", ""));
  return quantity >= 1 && quantity <= LARGEST_STORED_INTEGER ? quantity : null;
}

export function readPrintedPriceCents(text: string): number | null {
  const match = PRICE_PATTERN.exec(text.trim());
  if (match === null) {
    return null;
  }
  const reais = Number(match[1]?.replaceAll(".", ""));
  const decimals = match[2] ?? match[3] ?? "";
  const cents = Number(decimals.padEnd(2, "0"));
  const total = reais * 100 + cents;
  return Number.isSafeInteger(total) ? total : null;
}

const UNIT_GROUPS: Record<string, string[]> = {
  un: [
    "un",
    "und",
    "unid",
    "unidade",
    "unidades",
    "pc",
    "pcs",
    "peca",
    "pecas",
  ],
  m: ["m", "mt", "mts", "metro", "metros"],
  rl: ["rl", "rolo", "rolos"],
  cx: ["cx", "caixa", "caixas"],
};

function unitKey(unit: string): string {
  const folded = foldText(unit).trim().replace(/\.$/, "");
  for (const [group, spellings] of Object.entries(UNIT_GROUPS)) {
    if (spellings.includes(folded)) {
      return group;
    }
  }
  return folded;
}

export function unitsMatch(
  written: string | null,
  productUnit: string,
): boolean {
  return written === null || unitKey(written) === unitKey(productUnit);
}

const CONNECTING_WORDS = new Set([
  "a",
  "o",
  "as",
  "os",
  "de",
  "da",
  "do",
  "das",
  "dos",
  "e",
  "em",
  "com",
  "para",
  "por",
  "p",
  "c",
]);

export function descriptionWords(text: string): string[] {
  return foldText(text)
    .replace(/[^a-z0-9,]+/g, " ")
    .replace(/(?<!\d),|,(?!\d)/g, " ")
    .split(" ")
    .filter((word) => word !== "" && !CONNECTING_WORDS.has(word));
}

// The written description loses its notes in parentheses ("(cx)", "(azul)");
// the product description keeps them.
export function writtenDescriptionWords(text: string): string[] {
  return descriptionWords(text.replace(/\([^)]*\)/g, " "));
}

// A written word matches a product word that begins with it, also without a
// final plural "es" (more than 3 letters) or "s" (more than 2 letters).
export function wordMatches(written: string, productWord: string): boolean {
  if (productWord.startsWith(written)) {
    return true;
  }
  if (
    written.length > 3 &&
    written.endsWith("es") &&
    productWord.startsWith(written.slice(0, -2))
  ) {
    return true;
  }
  return (
    written.length > 2 &&
    written.endsWith("s") &&
    productWord.startsWith(written.slice(0, -1))
  );
}

const MAX_LINE_TEXT = 500;

const lineText = z.string().max(MAX_LINE_TEXT);

// The reading of one order line: text copied from the document, never a
// computed value. The model's final answer is validated with this schema.
export const orderLineReadingSchema = z.object({
  code: lineText.nullable(),
  description: lineText.min(1),
  quantity: lineText.nullable(),
  unit: lineText.nullable(),
  unitPrice: lineText.nullable(),
  excerpt: lineText.min(1),
});

export type OrderLineReading = z.infer<typeof orderLineReadingSchema>;

export interface CatalogProduct {
  id: string;
  erpId: string;
  description: string;
  unit: string;
  listPriceCents: number;
  active: boolean;
}

export interface CustomerForProposal {
  id: string;
  status: string;
  creditLimitCents: number;
  receivables: (CreditReceivable & { dueDate: Date })[];
}

export type OrderLineStatus =
  | "linked"
  | "needs_choice"
  | "not_found"
  | "inactive_product"
  | "unit_mismatch"
  | "invalid_quantity";

export interface ProposalCandidate {
  productId: string;
  erpId: string;
  description: string;
  unit: string;
  listPriceCents: number;
  active: boolean;
  unitMatches: boolean;
}

export interface ProposalLine {
  asWritten: OrderLineReading;
  status: OrderLineStatus;
  quantity: number | null;
  printedUnitPriceCents: number | null;
  priceDiffers: boolean;
  candidates: ProposalCandidate[];
}

export interface ProposalItem {
  productId: string;
  erpId: string;
  description: string;
  unit: string;
  quantity: number;
  listPriceCents: number;
  subtotalCents: number;
  lineIndexes: number[];
  needsSumConfirmation: boolean;
}

export interface ProposalCustomerCheck {
  customerId: string;
  status: string;
  availableCreditCents: number;
  overdueCount: number;
  overdueTotalCents: number;
}

export interface ProposalAlert {
  code:
    | "customer_not_active"
    | "over_credit_limit"
    | "overdue_receivables"
    | "inactive_product"
    | "price_differs"
    | "too_many_items"
    | "catalog_incomplete";
  customerId: string | null;
  lineIndex: number | null;
}

export interface OrderProposal {
  lines: ProposalLine[];
  items: ProposalItem[];
  proposedTotalCents: number;
  customerChecks: ProposalCustomerCheck[];
  alerts: ProposalAlert[];
}

const MAX_CANDIDATES = 10;

// The catalog is read up to this cap plus one product, so a larger catalog is
// noticed instead of being linked against a part of it.
export const MAX_CATALOG_PRODUCTS = 1000;

// More proposed items than an order may hold (RN-06) only raise an alert here;
// the draft routes refuse them.
const MAX_ORDER_ITEMS = 50;

// A description word this short says too little to contradict a code.
const MIN_AGREEMENT_WORD = 3;

const recifeDay = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Recife",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

// A code links its product only when the written description does not
// contradict it: at least one written word long enough must start a word of
// the product description. A description with no such word cannot contradict.
function descriptionAgrees(
  written: OrderLineReading,
  product: CatalogProduct,
): boolean {
  const words = writtenDescriptionWords(written.description).filter(
    (word) => word.length >= MIN_AGREEMENT_WORD,
  );
  if (words.length === 0) {
    return true;
  }
  const productWords = descriptionWords(product.description);
  return words.some((word) =>
    productWords.some((productWord) => wordMatches(word, productWord)),
  );
}

function findCandidates(
  written: OrderLineReading,
  catalog: CatalogProduct[],
): { found: CatalogProduct[]; disagrees: boolean } {
  const code = written.code?.trim().toLowerCase() ?? "";
  const byCode = catalog.filter((item) => item.erpId.toLowerCase() === code);
  if (code !== "" && byCode.length > 0) {
    return {
      found: byCode,
      disagrees: byCode.some((item) => !descriptionAgrees(written, item)),
    };
  }
  const words = writtenDescriptionWords(written.description);
  if (words.length === 0) {
    return { found: [], disagrees: false };
  }
  const found = catalog
    .filter((item) => {
      const productWords = descriptionWords(item.description);
      return words.every((word) =>
        productWords.some((productWord) => wordMatches(word, productWord)),
      );
    })
    .sort(byErpId);
  return { found, disagrees: false };
}

function readLine(
  written: OrderLineReading,
  catalog: CatalogProduct[],
): ProposalLine {
  const { found, disagrees } = findCandidates(written, catalog);
  const printed =
    written.unitPrice === null
      ? null
      : readPrintedPriceCents(written.unitPrice);
  const converted =
    written.quantity === null ? null : readQuantity(written.quantity);
  const candidates = (found.length > MAX_CANDIDATES ? [] : found).map(
    (item): ProposalCandidate => ({
      productId: item.id,
      erpId: item.erpId,
      description: item.description,
      unit: item.unit,
      listPriceCents: item.listPriceCents,
      active: item.active,
      unitMatches: unitsMatch(written.unit, item.unit),
    }),
  );
  const only = candidates.length === 1 ? candidates[0] : undefined;

  let status: OrderLineStatus;
  if (candidates.length === 0) {
    status = "not_found";
  } else if (only === undefined || disagrees) {
    status = "needs_choice";
  } else if (!only.active) {
    status = "inactive_product";
  } else if (!only.unitMatches) {
    status = "unit_mismatch";
  } else if (converted === null) {
    status = "invalid_quantity";
  } else {
    status = "linked";
  }

  return {
    asWritten: written,
    status,
    quantity:
      status === "linked" || status === "needs_choice" ? converted : null,
    printedUnitPriceCents: printed,
    priceDiffers:
      status === "linked" &&
      printed !== null &&
      only !== undefined &&
      printed !== only.listPriceCents,
    candidates,
  };
}

function sumLinkedLines(lines: ProposalLine[]): ProposalItem[] {
  const groups = new Map<string, ProposalItem>();
  lines.forEach((line, index) => {
    const only = line.candidates[0];
    if (
      line.status !== "linked" ||
      only === undefined ||
      line.quantity === null
    ) {
      return;
    }
    const existing = groups.get(only.productId);
    const quantity = (existing?.quantity ?? 0) + line.quantity;
    groups.set(only.productId, {
      productId: only.productId,
      erpId: only.erpId,
      description: only.description,
      unit: only.unit,
      quantity,
      listPriceCents: only.listPriceCents,
      subtotalCents: quantity * only.listPriceCents,
      lineIndexes: [...(existing?.lineIndexes ?? []), index],
      needsSumConfirmation: existing !== undefined,
    });
  });
  return [...groups.values()];
}

// Groups the linked lines by product. A product whose sum or subtotal passes
// the largest storable integer leaves the items, and its lines become invalid.
function groupItems(lines: ProposalLine[]): {
  lines: ProposalLine[];
  items: ProposalItem[];
} {
  const groups = sumLinkedLines(lines);
  const overflows = (item: ProposalItem) =>
    item.quantity > LARGEST_STORED_INTEGER ||
    item.subtotalCents > LARGEST_STORED_INTEGER;
  const invalidIndexes = new Set(
    groups.filter(overflows).flatMap((item) => item.lineIndexes),
  );
  return {
    lines: lines.map((line, index) =>
      invalidIndexes.has(index)
        ? {
            ...line,
            status: "invalid_quantity",
            quantity: null,
            priceDiffers: false,
          }
        : line,
    ),
    items: groups.filter((item) => !overflows(item)),
  };
}

function checkCustomer(
  customer: CustomerForProposal,
  today: string,
): ProposalCustomerCheck {
  const overdue = customer.receivables.filter(
    (item) => item.status !== "PAID" && calendarDate(item.dueDate) < today,
  );
  return {
    customerId: customer.id,
    status: customer.status,
    availableCreditCents: getAvailableCreditCents(
      customer.creditLimitCents,
      customer.receivables,
    ),
    overdueCount: overdue.length,
    overdueTotalCents: overdue.reduce((sum, item) => sum + item.amountCents, 0),
  };
}

// Customer alerts first, in the order of the checks and of the codes, then the
// line alerts in line order.
function buildAlerts(
  customerChecks: ProposalCustomerCheck[],
  lines: ProposalLine[],
  items: ProposalItem[],
  proposedTotalCents: number,
  catalogIncomplete: boolean,
): ProposalAlert[] {
  const alerts: ProposalAlert[] = [];
  if (catalogIncomplete) {
    alerts.push({
      code: "catalog_incomplete",
      customerId: null,
      lineIndex: null,
    });
  }
  if (items.length > MAX_ORDER_ITEMS) {
    alerts.push({ code: "too_many_items", customerId: null, lineIndex: null });
  }
  for (const check of customerChecks) {
    const customerId = check.customerId;
    if (check.status !== "ACTIVE") {
      alerts.push({ code: "customer_not_active", customerId, lineIndex: null });
    }
    if (proposedTotalCents > check.availableCreditCents) {
      alerts.push({ code: "over_credit_limit", customerId, lineIndex: null });
    }
    if (check.overdueCount > 0) {
      alerts.push({ code: "overdue_receivables", customerId, lineIndex: null });
    }
  }
  lines.forEach((line, lineIndex) => {
    if (line.status === "inactive_product") {
      alerts.push({ code: "inactive_product", customerId: null, lineIndex });
    }
    if (line.priceDiffers) {
      alerts.push({ code: "price_differs", customerId: null, lineIndex });
    }
  });
  return alerts;
}

export function buildOrderProposal(
  reading: { lines: OrderLineReading[] },
  catalog: CatalogProduct[],
  customers: CustomerForProposal[],
  today: Date,
): OrderProposal {
  const catalogIncomplete = catalog.length > MAX_CATALOG_PRODUCTS;
  const linkable = catalogIncomplete ? [] : catalog;
  const { lines, items } = groupItems(
    reading.lines.map((written) => readLine(written, linkable)),
  );
  const proposedTotalCents = items.reduce(
    (sum, item) => sum + item.subtotalCents,
    0,
  );
  const todayInRecife = recifeDay.format(today);
  const customerChecks = customers.map((customer) =>
    checkCustomer(customer, todayInRecife),
  );
  return {
    lines,
    items,
    proposedTotalCents,
    customerChecks,
    alerts: buildAlerts(
      customerChecks,
      lines,
      items,
      proposedTotalCents,
      catalogIncomplete,
    ),
  };
}
