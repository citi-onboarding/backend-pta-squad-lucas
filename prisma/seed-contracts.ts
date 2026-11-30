import type { Database } from "../src/shared/database/create-database.js";

interface SeedCustomer {
  erpId: string;
  name: string;
  cnpj: string;
  city: string;
  state: string;
  segment: string;
  creditLimitCents: number;
  erpSellerName: string;
}

interface SeedContract {
  number: string;
  customerErpId: string;
  startDate: string;
  endDate: string;
  noticeDays: number;
  autoRenew: boolean;
  hasAmendment: boolean;
  paymentTerms: string;
  minVolumeCents: number;
}

// Customers are created only when no customer has their CNPJ: the ERP sync owns
// them afterwards.
// Data comes from the prototype; credit limits are in cents.
const customers: SeedCustomer[] = [
  {
    erpId: "C0091",
    name: "Materiais Belo Jardim S.A.",
    cnpj: "61636375000137",
    city: "Recife",
    state: "PE",
    segment: "Indústria",
    creditLimitCents: 47_300_000,
    erpSellerName: "Carla Menezes",
  },
  {
    erpId: "C0032",
    name: "Construtora Maracatu Ltda",
    cnpj: "85320070000180",
    city: "Recife",
    state: "PE",
    segment: "Construtora",
    creditLimitCents: 37_500_000,
    erpSellerName: "Patrícia Lins",
  },
  {
    erpId: "C0093",
    name: "Construções Ipojuca S.A.",
    cnpj: "39098671000172",
    city: "Recife",
    state: "PE",
    segment: "Construtora",
    creditLimitCents: 38_000_000,
    erpSellerName: "Carla Menezes",
  },
  {
    erpId: "C0010",
    name: "Construções Sobral S.A.",
    cnpj: "83571250000109",
    city: "Caruaru",
    state: "PE",
    segment: "Indústria",
    creditLimitCents: 50_900_000,
    erpSellerName: "Juliana Freitas",
  },
  {
    erpId: "C0107",
    name: "Serviços Elétricos Palmares Ltda",
    cnpj: "10533783000122",
    city: "João Pessoa",
    state: "PB",
    segment: "Construtora",
    creditLimitCents: 47_100_000,
    erpSellerName: "Juliana Freitas",
  },
  {
    erpId: "C0014",
    name: "Comercial Surubim Ltda",
    cnpj: "45764479000170",
    city: "João Pessoa",
    state: "PB",
    segment: "Construtora",
    creditLimitCents: 33_500_000,
    erpSellerName: "Patrícia Lins",
  },
];

// Terms read from the signed documents. CF-2025-016 holds the terms after its
// first amendment.
const contracts: SeedContract[] = [
  {
    number: "CF-2025-011",
    customerErpId: "C0091",
    startDate: "2025-11-01",
    endDate: "2026-10-31",
    noticeDays: 30,
    autoRenew: false,
    hasAmendment: false,
    paymentTerms: "Boleto em 30 e 60 dias",
    minVolumeCents: 7_000_000,
  },
  {
    number: "CF-2025-014",
    customerErpId: "C0032",
    startDate: "2025-12-01",
    endDate: "2026-11-30",
    noticeDays: 30,
    autoRenew: false,
    hasAmendment: false,
    paymentTerms: "Boleto em 30, 60 e 90 dias",
    minVolumeCents: 4_000_000,
  },
  {
    number: "CF-2025-019",
    customerErpId: "C0093",
    startDate: "2025-12-10",
    endDate: "2026-12-09",
    noticeDays: 15,
    autoRenew: false,
    hasAmendment: false,
    paymentTerms: "Boleto em 28 dias",
    minVolumeCents: 3_500_000,
  },
  {
    number: "CF-2026-002",
    customerErpId: "C0010",
    startDate: "2026-01-15",
    endDate: "2027-01-14",
    noticeDays: 30,
    autoRenew: false,
    hasAmendment: false,
    paymentTerms: "Boleto em 30 e 60 dias",
    minVolumeCents: 6_000_000,
  },
  {
    number: "CF-2026-005",
    customerErpId: "C0107",
    startDate: "2026-03-01",
    endDate: "2027-02-28",
    noticeDays: 60,
    autoRenew: true,
    hasAmendment: false,
    paymentTerms: "Boleto em 30, 60 e 90 dias",
    minVolumeCents: 5_000_000,
  },
  {
    number: "CF-2025-016",
    customerErpId: "C0014",
    startDate: "2025-11-16",
    endDate: "2027-05-15",
    noticeDays: 30,
    autoRenew: false,
    hasAmendment: true,
    paymentTerms: "Boleto em 30 e 60 dias",
    minVolumeCents: 5_500_000,
  },
];

type Transaction = Parameters<Parameters<Database["$transaction"]>[0]>[0];

// The ERP code comes from the prototype and is not verified, so the CNPJ decides
// which customer a contract belongs to; the code only names a new customer.
async function resolveCustomerId(
  transaction: Transaction,
  customer: SeedCustomer,
  contractNumber: string,
): Promise<string> {
  const byCnpj = await transaction.customer.findFirst({
    where: { cnpj: customer.cnpj },
    select: { id: true },
  });
  if (byCnpj) {
    return byCnpj.id;
  }
  const byCode = await transaction.customer.findUnique({
    where: { erpId: customer.erpId },
    select: { id: true },
  });
  if (byCode) {
    throw new Error(
      `Seed customer ${customer.erpId} for contract ${contractNumber} belongs to another CNPJ.`,
    );
  }
  const created = await transaction.customer.create({
    data: { ...customer, status: "ACTIVE" },
    select: { id: true },
  });
  return created.id;
}

export async function seedContracts(database: Database): Promise<void> {
  const customersByCode = new Map(customers.map((c) => [c.erpId, c]));

  // One transaction: a refused code leaves no contract or customer behind.
  await database.$transaction(async (transaction) => {
    for (const { customerErpId, startDate, endDate, ...terms } of contracts) {
      const customer = customersByCode.get(customerErpId);
      if (customer === undefined) {
        throw new Error(`Seed customer ${customerErpId} is missing.`);
      }
      const customerId = await resolveCustomerId(
        transaction,
        customer,
        terms.number,
      );
      const data = {
        ...terms,
        customerId,
        startDate: new Date(`${startDate}T00:00:00.000Z`),
        endDate: new Date(`${endDate}T00:00:00.000Z`),
        file: `contracts/${terms.number}.pdf`,
      };
      await transaction.contract.upsert({
        where: { number: terms.number },
        update: data,
        create: data,
      });
    }
  });
}
