import { extractValidCnpjs } from "./cnpj.js";

const MAX_OPTIONS = 10;

export interface CustomerRecord {
  id: string;
  erpId: string;
  name: string;
  cnpj: string;
}

export interface CustomerLookup {
  findByCnpjs(cnpjs: string[]): Promise<CustomerRecord[]>;
  // May return more customers than match: the decision applies the name rule.
  findNameCandidates(fragment: string): Promise<CustomerRecord[]>;
}

export interface CustomerDecisionInput {
  cnpjs: string[];
  customerName: string | null;
}

export interface CustomerDecision {
  outcome: "confirmed" | "needs_choice" | "not_found";
  match: CustomerRecord | null;
  options: CustomerRecord[];
}

function compareCustomers(a: CustomerRecord, b: CustomerRecord): number {
  if (a.name !== b.name) {
    return a.name < b.name ? -1 : 1;
  }
  if (a.erpId === b.erpId) {
    return 0;
  }
  return a.erpId < b.erpId ? -1 : 1;
}

function toOptions(customers: CustomerRecord[]): CustomerRecord[] {
  const unique = [...new Map(customers.map((c) => [c.id, c])).values()];
  return unique.sort(compareCustomers).slice(0, MAX_OPTIONS);
}

function needsChoice(customers: CustomerRecord[]): CustomerDecision {
  return {
    outcome: "needs_choice",
    match: null,
    options: toOptions(customers),
  };
}

const notFound: CustomerDecision = {
  outcome: "not_found",
  match: null,
  options: [],
};

// The customer outcome is decided here, from the identifiers read in the
// document. Anything else the model says about the customer is never used.
export async function decideCustomer(
  input: CustomerDecisionInput,
  lookup: CustomerLookup,
): Promise<CustomerDecision> {
  const validCnpjs = extractValidCnpjs(input.cnpjs);

  if (validCnpjs.length > 0) {
    const found = await lookup.findByCnpjs(validCnpjs);
    const first = found[0];

    if (first === undefined) {
      return notFound;
    }
    if (validCnpjs.length === 1 && found.length === 1) {
      return { outcome: "confirmed", match: first, options: [] };
    }
    return needsChoice(found);
  }

  const fragment = input.customerName?.trim().toLowerCase() ?? "";
  if (fragment === "") {
    return notFound;
  }

  const candidates = await lookup.findNameCandidates(fragment);
  const matches = candidates.filter((customer) =>
    customer.name.toLowerCase().includes(fragment),
  );

  return matches.length === 0 ? notFound : needsChoice(matches);
}
