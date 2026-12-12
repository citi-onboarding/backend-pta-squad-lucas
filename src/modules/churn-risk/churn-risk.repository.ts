import type { Database } from "../../shared/database/create-database.js";
import type { Prisma } from "../../shared/database/generated/client.js";
import type { ChurnRiskList } from "./churn-risk.schemas.js";
import type { ChurnRiskRepository } from "./churn-risk.service.js";

type RiskItem = ChurnRiskList["items"][number];
type RiskRow = Omit<
  RiskItem,
  "calculatedAt" | "lastPurchaseDate" | "revenue12mCents" | "contact" | "seller"
> & {
  calculatedAt: Date;
  lastPurchaseDate: string | null;
  revenue12mCents: bigint;
  sellerId: string | null;
  sellerName: string | null;
  erpSellerName: string | null;
  contactedAt: Date | null;
  recorderId: string | null;
  recorderName: string | null;
};

const cutoff = "2026-10-01";
const contactSelect = {
  contactedAt: true,
  recordedBy: { select: { id: true, name: true } },
} as const;

async function lockRisk(
  transaction: Prisma.TransactionClient,
  { customerCode, sellerId }: Parameters<ChurnRiskRepository["undo"]>[0],
) {
  // Lock both records so competing mutations serialize and the portfolio and
  // calculation cannot change between authorization and the contact write.
  const [row] = await transaction.$queryRaw<
    { customerId: string; calculatedAt: Date }[]
  >`
    SELECT c.id AS "customerId", r.calculated_at AS "calculatedAt"
    FROM customers c
    JOIN churn_risks r ON r.customer_code = c.erp_id
    WHERE c.erp_id = ${customerCode}
      AND r.band IN ('HIGH', 'MEDIUM')
      AND (${sellerId}::text IS NULL OR c.seller_id = ${sellerId})
    FOR UPDATE OF c, r
  `;
  return row;
}

export class PrismaChurnRiskRepository implements ChurnRiskRepository {
  constructor(private readonly database: Database) {}

  async list(sellerId: string | null, day: string): Promise<RiskItem[]> {
    const rows = await this.database.$queryRaw<RiskRow[]>`
      SELECT c.id AS "customerId", c.erp_id AS "customerCode", c.name AS "customerName",
             c.segment, seller.id AS "sellerId", seller.name AS "sellerName",
             c.erp_seller_name AS "erpSellerName", r.band, r.probability,
             r.main_reason AS "mainReason", r.calculated_at AS "calculatedAt",
             to_char(purchase.day, 'YYYY-MM-DD') AS "lastPurchaseDate",
             revenue.cents AS "revenue12mCents", contact.contacted_at AS "contactedAt",
             recorder.id AS "recorderId", recorder.name AS "recorderName"
      FROM churn_risks r
      JOIN customers c ON c.erp_id = r.customer_code
      LEFT JOIN users seller ON seller.id = c.seller_id
      CROSS JOIN LATERAL (
        WITH erp_purchases AS (
          SELECT e.erp_order_number, MIN(e.issued_at) AS order_day
          FROM receivables e
          WHERE e.customer_id = c.id
            AND NOT EXISTS (
              SELECT 1 FROM orders o WHERE o.erp_order_number = e.erp_order_number
                AND o.status IN ('SENT_TO_ERP', 'APPROVED')
            )
          GROUP BY e.erp_order_number
        )
        SELECT MAX(order_day) AS day FROM (
          SELECT o.created_at AS order_day
          FROM orders o
          WHERE o.customer_id = c.id AND o.status IN ('SENT_TO_ERP', 'APPROVED')
          UNION ALL
          SELECT order_day FROM erp_purchases
          UNION ALL
          SELECT MIN(h.date)
          FROM historical_order_items h
          WHERE h.customer_code = c.erp_id AND h.status = 'INVOICED'
            AND NOT EXISTS (
              SELECT 1 FROM orders o WHERE o.erp_order_number = h.order_number
                AND o.status IN ('SENT_TO_ERP', 'APPROVED')
            )
            AND NOT EXISTS (
              SELECT 1 FROM erp_purchases e WHERE e.erp_order_number = h.order_number
            )
          GROUP BY h.order_number
        ) AS orders_for_customer
      ) purchase
      CROSS JOIN LATERAL (
        SELECT COALESCE(SUM(amount), 0) AS cents FROM (
          SELECT e.amount_cents AS amount FROM receivables e
          WHERE e.customer_id = c.id
            AND e.issued_at >= GREATEST(${cutoff}::date, ${day}::date - INTERVAL '1 year' + INTERVAL '1 day')
            AND e.issued_at < ${day}::date + INTERVAL '1 day'
          UNION ALL
          SELECT h.amount_cents FROM historical_receivables h
          WHERE h.customer_code = c.erp_id AND h.status <> 'REVERSED'
            AND h.issued_at >= ${day}::date - INTERVAL '1 year' + INTERVAL '1 day'
            AND h.issued_at < LEAST(${cutoff}::date, ${day}::date + INTERVAL '1 day')
            AND NOT EXISTS (SELECT 1 FROM receivables e WHERE e.erp_id = h.title_id)
        ) AS unified_receivables
      ) revenue
      LEFT JOIN LATERAL (
        SELECT cc.contacted_at, cc.recorded_by_id FROM churn_contacts cc
        WHERE cc.customer_id = c.id AND cc.contacted_at >= r.calculated_at
        ORDER BY cc.contacted_at DESC, cc.id DESC LIMIT 1
      ) contact ON TRUE
      LEFT JOIN users recorder ON recorder.id = contact.recorded_by_id
      WHERE r.band IN ('HIGH', 'MEDIUM')
        AND (${sellerId}::text IS NULL OR c.seller_id = ${sellerId})
      ORDER BY r.probability DESC, c.erp_id ASC
    `;
    return rows.map(
      ({
        calculatedAt,
        revenue12mCents,
        sellerId,
        sellerName,
        erpSellerName,
        contactedAt,
        recorderId,
        recorderName,
        ...item
      }) => ({
        ...item,
        calculatedAt: calculatedAt.toISOString(),
        revenue12mCents: Number(revenue12mCents),
        seller:
          sellerId !== null && sellerName !== null
            ? { id: sellerId, name: sellerName }
            : erpSellerName
              ? { id: erpSellerName, name: erpSellerName }
              : null,
        contact:
          contactedAt !== null && recorderId !== null && recorderName !== null
            ? {
                contactedAt: contactedAt.toISOString(),
                recordedBy: { id: recorderId, name: recorderName },
              }
            : null,
      }),
    );
  }

  record(
    ...[target, recordedById, now]: Parameters<ChurnRiskRepository["record"]>
  ) {
    return this.database.$transaction(async (transaction) => {
      const risk = await lockRisk(transaction, target);
      if (!risk) return null;
      const existing = await transaction.churnContact.findFirst({
        where: {
          customerId: risk.customerId,
          contactedAt: { gte: risk.calculatedAt },
        },
        orderBy: [{ contactedAt: "desc" }, { id: "desc" }],
        select: contactSelect,
      });
      const contact =
        existing ??
        (await transaction.churnContact.create({
          data: {
            customerId: risk.customerId,
            recordedById,
            contactedAt: now < risk.calculatedAt ? risk.calculatedAt : now,
          },
          select: contactSelect,
        }));
      return {
        contactedAt: contact.contactedAt.toISOString(),
        recordedBy: contact.recordedBy,
      };
    });
  }

  undo(target: Parameters<ChurnRiskRepository["undo"]>[0]) {
    return this.database.$transaction(async (transaction) => {
      const risk = await lockRisk(transaction, target);
      if (!risk) return false;
      await transaction.churnContact.deleteMany({
        where: {
          customerId: risk.customerId,
          contactedAt: { gte: risk.calculatedAt },
        },
      });
      return true;
    });
  }
}
