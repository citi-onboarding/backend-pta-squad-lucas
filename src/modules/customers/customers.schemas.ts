import { z } from "../../shared/http/openapi-zod.js";

// Strict: no query parameter can choose a portfolio (RN-08).
export const customerSearchQuerySchema = z.strictObject({
  q: z.string().trim().max(100).default(""),
});

export const customerParamsSchema = z.strictObject({ id: z.uuid() });

export const customerSummarySchema = z.strictObject({
  id: z.uuid(),
  erpId: z.string(),
  name: z.string(),
});

export const customerSearchResultSchema = z.strictObject({
  customers: z.array(customerSummarySchema),
});

export const customerCardSchema = z.strictObject({
  id: z.uuid(),
  erpId: z.string(),
  name: z.string(),
  status: z.enum(["ACTIVE", "BLOCKED", "INACTIVE", "PROSPECT"]),
});

export type CustomerSummary = z.infer<typeof customerSummarySchema>;
export type CustomerCard = z.infer<typeof customerCardSchema>;
