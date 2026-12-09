import { z } from "zod";

import type {
  CatalogProduct,
  CustomerForProposal,
} from "./triage-order-draft.js";

export const MAX_TOOL_RECORDS = 20;

export interface CustomerRow {
  id: string;
  erpId: string;
  name: string;
  cnpj: string;
  city: string;
  state: string;
  segment: string;
  status: string;
  creditLimitCents: number;
}

export interface ReceivableRow {
  id: string;
  erpId: number;
  customerId: string;
  erpOrderNumber: number;
  installment: string;
  amountCents: number;
  issuedAt: Date;
  dueDate: Date;
  paidAt: Date | null;
  status: string;
}

export interface ProductRow {
  id: string;
  erpId: string;
  description: string;
  category: string;
  unit: string;
  listPriceCents: number;
  active: boolean;
}

export interface ContractRow {
  id: string;
  number: string;
  customerId: string;
  startDate: Date;
  endDate: Date;
  noticeDays: number;
  autoRenew: boolean;
  paymentTerms: string;
  minVolumeCents: number;
  hasAmendment: boolean;
  file: string | null;
}

// Read-only on purpose: there is no method that creates, changes, or deletes.
export interface TriageReadRepository {
  findCustomers(
    filter: { cnpj?: string; name?: string },
    limit: number,
  ): Promise<CustomerRow[]>;
  listReceivables(customerId: string, limit: number): Promise<ReceivableRow[]>;
  listProducts(search: string, limit: number): Promise<ProductRow[]>;
  listContracts(customerId: string, limit: number): Promise<ContractRow[]>;
  listCatalog(): Promise<CatalogProduct[]>;
  readCustomerChecks(customerIds: string[]): Promise<CustomerForProposal[]>;
}

export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export type ToolResult =
  { ok: true; records: object[] } | { ok: false; error: string };

export interface TriageTools {
  definitions: ToolDefinition[];
  run(name: string, input: unknown): Promise<ToolResult>;
}

// The one rule for showing a tool name outside the model exchange (logs and
// steps). The name comes from the model, which reads untrusted text, so only
// a tool that is offered is ever shown.
export function safeToolName(
  tools: Pick<TriageTools, "definitions">,
  name: string,
): string {
  return tools.definitions.some((tool) => tool.name === name)
    ? name
    : "unknown";
}

interface Tool {
  name: string;
  description: string;
  schema: z.ZodType;
  execute(input: unknown): Promise<object[]>;
}

// Ties the input type of "execute" to the schema, then hides it behind unknown
// so every tool can live in one list. The schema is always checked first.
function defineTool<Schema extends z.ZodType>(definition: {
  name: string;
  description: string;
  schema: Schema;
  execute(input: z.output<Schema>): Promise<object[]>;
}): Tool {
  return {
    name: definition.name,
    description: definition.description,
    schema: definition.schema,
    execute: (input) => definition.execute(definition.schema.parse(input)),
  };
}

const customerIdInput = z.object({ customerId: z.string().min(1) });

function iso(date: Date): string {
  return date.toISOString();
}

export function createTriageTools(
  repository: TriageReadRepository,
): TriageTools {
  const tools: Tool[] = [
    defineTool({
      name: "find_customer",
      description:
        "Find customers by CNPJ (any formatting) or by part of the name. Returns stored customer fields, at most 20.",
      schema: z.object({
        cnpj: z.string().optional(),
        name: z.string().optional(),
      }),
      execute(input) {
        const cnpj = input.cnpj?.replace(/\D/g, "") ?? "";
        const name = input.name?.trim() ?? "";
        if (cnpj === "" && name === "") {
          throw new InvalidToolInput("Provide a CNPJ or a name.");
        }
        const filter = {
          ...(cnpj === "" ? {} : { cnpj }),
          ...(name === "" ? {} : { name }),
        };
        return repository.findCustomers(filter, MAX_TOOL_RECORDS);
      },
    }),
    defineTool({
      name: "list_receivables",
      description:
        "List the stored receivables of a customer by customer id, at most 20. Raw rows only.",
      schema: customerIdInput,
      async execute(input) {
        const rows = await repository.listReceivables(
          input.customerId,
          MAX_TOOL_RECORDS,
        );
        return rows.map((row) => ({
          ...row,
          issuedAt: iso(row.issuedAt),
          dueDate: iso(row.dueDate),
          paidAt: row.paidAt === null ? null : iso(row.paidAt),
        }));
      },
    }),
    defineTool({
      name: "list_products",
      description:
        "List products whose description contains the text, at most 20.",
      schema: z.object({ search: z.string().trim().min(1) }),
      execute: (input) =>
        repository.listProducts(input.search, MAX_TOOL_RECORDS),
    }),
    defineTool({
      name: "list_contracts",
      description:
        "List the stored contracts of a customer by customer id, at most 20. Raw rows only.",
      schema: customerIdInput,
      async execute(input) {
        const rows = await repository.listContracts(
          input.customerId,
          MAX_TOOL_RECORDS,
        );
        return rows.map((row) => ({
          ...row,
          startDate: iso(row.startDate),
          endDate: iso(row.endDate),
        }));
      },
    }),
  ];

  return {
    definitions: tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: z.toJSONSchema(tool.schema),
    })),
    async run(name, input) {
      const tool = tools.find((candidate) => candidate.name === name);
      if (tool === undefined) {
        return { ok: false, error: "Unknown tool." };
      }

      const parsed = tool.schema.safeParse(input);
      if (!parsed.success) {
        const problems = parsed.error.issues
          .map(
            (issue) => `${issue.path.join(".") || "input"}: ${issue.message}`,
          )
          .join("; ");
        return { ok: false, error: `Invalid arguments. ${problems}` };
      }

      try {
        const records = await tool.execute(parsed.data);
        return { ok: true, records: records.slice(0, MAX_TOOL_RECORDS) };
      } catch (error) {
        if (error instanceof InvalidToolInput) {
          return { ok: false, error: `Invalid arguments. ${error.message}` };
        }
        throw error;
      }
    },
  };
}

class InvalidToolInput extends Error {}
