import { z } from "../../shared/http/openapi-zod.js";

export const SEARCH_RULES = {
  minQueryLength: 2,
  maxQueryLength: 100,
  maxResults: 20,
  // The list of an empty text, which has no search to narrow it.
  maxListResults: 100,
} as const;

// Strict: no query parameter can choose a portfolio (RN-08).
export const customerSearchQuerySchema = z.strictObject({
  q: z
    .string()
    .trim()
    .max(SEARCH_RULES.maxQueryLength)
    // PostgreSQL rejects a NUL byte in a text parameter.
    .refine((text) => !text.includes("\0"), "Must not contain a NUL character")
    .default("")
    .describe(
      `Search text. Matches a customer whose name contains it, whose customer code starts with it (any case), or, when it is made only of digits and the CNPJ punctuation . / - and spaces, whose CNPJ digits start with its digits (at least ${String(SEARCH_RULES.minQueryLength)}). Empty lists the portfolio.`,
    ),
});

export const customerParamsSchema = z.strictObject({ id: z.uuid() });

const customerStatusSchema = z.enum([
  "ACTIVE",
  "BLOCKED",
  "INACTIVE",
  "PROSPECT",
]);

export const customerSummarySchema = z.strictObject({
  id: z.uuid(),
  erpId: z.string(),
  name: z.string(),
  cnpj: z.string(),
  city: z.string(),
  state: z.string(),
  segment: z.string(),
  status: customerStatusSchema,
  seller: z.strictObject({ id: z.uuid(), name: z.string() }).nullable(),
});

export const customerSearchResultSchema = z.strictObject({
  customers: z.array(customerSummarySchema),
});

// Why the caller cannot start a new order (RN-02).
export const NEW_ORDER_BLOCKS = {
  customerNotActive: "customer-not-active",
  roleCannotOrder: "role-cannot-order",
} as const;

// Amounts may be zero or negative: they are shown as the ERP sends them.
export const customerCardSchema = z.strictObject({
  ...customerSummarySchema.shape,
  erpSellerName: z.string().nullable(),
  credit: z.strictObject({
    limitCents: z.int(),
    openCents: z.int(),
    overdueCents: z.int(),
    availableCents: z.int(),
  }),
  overdueReceivables: z.array(
    z.strictObject({
      erpId: z.int(),
      installment: z.string(),
      amountCents: z.int(),
      dueDate: z.iso.date(),
      daysOverdue: z.int().positive(),
    }),
  ),
  newOrder: z.strictObject({
    allowed: z.boolean(),
    reason: z.enum(NEW_ORDER_BLOCKS).nullable(),
  }),
  risk: z
    .strictObject({
      band: z.enum(["HIGH", "MEDIUM", "LOW"]),
      mainReason: z.string(),
      calculatedAt: z.iso.datetime(),
    })
    .nullable(),
  erpRefreshedAt: z.iso
    .datetime()
    .nullable()
    .describe(
      "When this customer's ERP data shown here was read, by the last refresh or synchronization (UTC). Null when it was never read with a recorded time.",
    ),
});

export type CustomerSummary = z.infer<typeof customerSummarySchema>;
export type CustomerCard = z.infer<typeof customerCardSchema>;
