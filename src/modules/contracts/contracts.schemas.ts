import { z } from "../../shared/http/openapi-zod.js";

export const contractStatusKindSchema = z.enum([
  "EXPIRED",
  "NOTICE_OVERDUE",
  "NOTIFY_BY",
  "ON_TRACK",
]);

export type ContractStatusKind = z.infer<typeof contractStatusKindSchema>;

export const contractListItemSchema = z.strictObject({
  id: z.string(),
  number: z.string(),
  customer: z.strictObject({ code: z.string(), name: z.string() }),
  endDate: z.iso.date(),
  noticeDays: z.int().nonnegative(),
  noticeDeadline: z.iso.date(),
  autoRenew: z.boolean(),
  hasAmendment: z.boolean(),
  status: z.strictObject({ kind: contractStatusKindSchema }),
  daysUntilDeadline: z.int(),
});

export const contractListSchema = z.array(contractListItemSchema);

// The manager's registration of a contract. Calendar days only (ADR-0007).
export const createContractBodySchema = z
  .strictObject({
    number: z.string().trim().min(1).max(40),
    customerId: z.uuid(),
    startDate: z.iso.date(),
    endDate: z.iso.date(),
    noticeDays: z.int().min(0).max(365),
    autoRenew: z.boolean(),
    hasAmendment: z.boolean(),
    paymentTerms: z.string().trim().min(1).max(500),
    minVolumeCents: z.int().min(0).max(2_147_483_647),
  })
  .refine((body) => body.endDate >= body.startDate, {
    path: ["endDate"],
    message: "The end date must not be earlier than the start date.",
  });
