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
