// Local tool, never run in CI: it sends a folder of sample PDFs to a running
// API and builds a Markdown report of what the triage proposed. The Markdown
// assembly is pure; HTTP and the folder come in through injected ports.

const DEFAULT_BASE_URL = "http://localhost:3000";
const EMPTY = "—";

export interface SampleLine {
  asWritten: {
    description: string;
    quantity: string | null;
    unit: string | null;
  };
  status: string;
  candidates: { erpId: string }[];
}

export interface SampleResult {
  classification: string;
  customer: {
    outcome: string;
    match: { name: string } | null;
    options: { name: string }[];
  };
  orderProposal: {
    lines: SampleLine[];
    items: { needsSumConfirmation: boolean }[];
    alerts: { code: string }[];
  } | null;
}

export type FileOutcome =
  | { kind: "ok"; result: SampleResult }
  | { kind: "failed"; status: number; title: string };

export interface ReportEntry {
  file: string;
  durationMs: number;
  outcome: FileOutcome;
}

// A text that goes into a table cell: no pipe and no line break.
function cell(text: string): string {
  return text.replaceAll("|", "\\|").replace(/\s*\r?\n\s*/g, " ");
}

function row(cells: string[]): string {
  return `| ${cells.map(cell).join(" | ")} |`;
}

function customerText(customer: SampleResult["customer"]): string {
  switch (customer.outcome) {
    case "confirmed":
      return `confirmed: ${customer.match?.name ?? ""}`;
    case "needs_choice":
      return `needs_choice: ${customer.options.map((item) => item.name).join("; ")}`;
    default:
      return customer.outcome;
  }
}

function reviewReasons(lines: SampleLine[]): string {
  const counts = new Map<string, number>();
  for (const line of lines) {
    if (line.status !== "linked" && line.status !== "needs_choice") {
      counts.set(line.status, (counts.get(line.status) ?? 0) + 1);
    }
  }
  const text = [...counts.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([status, count]) => `${status} ${String(count)}`)
    .join(", ");
  return text === "" ? "0" : text;
}

function seconds(durationMs: number): string {
  return (durationMs / 1000).toFixed(1);
}

function summaryRow(entry: ReportEntry): string {
  const time = seconds(entry.durationMs);
  if (entry.outcome.kind === "failed") {
    return row([
      entry.file,
      "falhou",
      ...Array.from({ length: 7 }, () => EMPTY),
      time,
      "",
    ]);
  }
  const { result } = entry.outcome;
  const proposal = result.orderProposal;
  if (proposal === null) {
    return row([
      entry.file,
      result.classification,
      customerText(result.customer),
      ...Array.from({ length: 6 }, () => EMPTY),
      time,
      "",
    ]);
  }
  const count = (status: string) =>
    String(proposal.lines.filter((line) => line.status === status).length);
  return row([
    entry.file,
    result.classification,
    customerText(result.customer),
    String(proposal.lines.length),
    count("linked"),
    count("needs_choice"),
    reviewReasons(proposal.lines),
    String(proposal.items.filter((item) => item.needsSumConfirmation).length),
    [...new Set(proposal.alerts.map((alert) => alert.code))].join(", ") ||
      EMPTY,
    time,
    "",
  ]);
}

function orderSection(file: string, lines: SampleLine[]): string {
  const rows = lines.map((line, index) =>
    row([
      String(index + 1),
      line.asWritten.description,
      [line.asWritten.quantity, line.asWritten.unit]
        .filter((part) => part !== null)
        .join(" ") || EMPTY,
      line.status,
      line.candidates.map((item) => item.erpId).join(", ") || EMPTY,
    ]),
  );
  return [
    `## ${file}`,
    "",
    "| # | Descrição escrita | Quantidade e unidade escritas | Status | Código ligado ou candidatos |",
    "| --- | --- | --- | --- | --- |",
    ...rows,
  ].join("\n");
}

export function buildReport(entries: ReportEntry[]): string {
  const parts = [
    "# Relatório de amostras da triagem",
    [
      "| Arquivo | Classificação | Cliente | Linhas | Ligadas | Para escolha | Para revisão | Somas a confirmar | Alertas | Tempo (s) | Conferido |",
      "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
      ...entries.map(summaryRow),
    ].join("\n"),
  ];

  for (const entry of entries) {
    if (entry.outcome.kind === "ok" && entry.outcome.result.orderProposal) {
      parts.push(
        orderSection(entry.file, entry.outcome.result.orderProposal.lines),
      );
    }
  }

  const failures = entries.flatMap((entry) =>
    entry.outcome.kind === "failed"
      ? [
          `- ${entry.file}: ${entry.outcome.status === 0 ? "sem resposta" : `HTTP ${String(entry.outcome.status)}`}, ${entry.outcome.title}`,
        ]
      : [],
  );
  if (failures.length > 0) {
    parts.push(["## Falhas", "", ...failures].join("\n"));
  }
  return `${parts.join("\n\n")}\n`;
}

export function parseArguments(argv: string[]): {
  folder: string;
  out: string | null;
} {
  let folder: string | null = null;
  let out: string | null = null;
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index] ?? "";
    if (argument === "--out") {
      index += 1;
      const value = argv[index];
      if (value === undefined) {
        throw new Error("--out needs a file name.");
      }
      out = value;
    } else if (folder === null) {
      folder = argument;
    } else {
      throw new Error("Give only one folder.");
    }
  }
  if (folder === null) {
    throw new Error("Usage: triage:sample-report <folder> [--out <file.md>]");
  }
  return { folder, out };
}

export interface ReportSettings {
  email: string;
  password: string;
  baseUrl: string;
}

export function readReportSettings(
  env: Record<string, string | undefined>,
): ReportSettings {
  const email = env.TRIAGE_REPORT_EMAIL;
  const password = env.TRIAGE_REPORT_PASSWORD;
  if (email === undefined || email === "") {
    throw new Error("Missing environment variable TRIAGE_REPORT_EMAIL.");
  }
  if (password === undefined || password === "") {
    throw new Error("Missing environment variable TRIAGE_REPORT_PASSWORD.");
  }
  return {
    email,
    password,
    baseUrl: env.TRIAGE_REPORT_BASE_URL ?? DEFAULT_BASE_URL,
  };
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface SampleFolder {
  list(): Promise<string[]>;
  read(name: string): Promise<Buffer>;
}

export interface SampleReportDeps extends ReportSettings {
  folder: SampleFolder;
  fetch: FetchLike;
  now: () => number;
}

async function signIn(deps: SampleReportDeps): Promise<string> {
  const response = await deps.fetch(`${deps.baseUrl}/api/v1/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email: deps.email,
      password: deps.password,
      client: "mobile",
    }),
  });
  const body = response.ok
    ? ((await response.json()) as { accessToken?: unknown })
    : null;
  if (typeof body?.accessToken !== "string") {
    throw new Error("The sign-in failed.");
  }
  return body.accessToken;
}

async function triageFile(
  deps: SampleReportDeps,
  token: string,
  name: string,
): Promise<FileOutcome> {
  try {
    const form = new FormData();
    form.append(
      "file",
      new Blob([await deps.folder.read(name)], { type: "application/pdf" }),
      name,
    );
    const response = await deps.fetch(`${deps.baseUrl}/api/v1/triage`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });
    if (response.ok) {
      return { kind: "ok", result: (await response.json()) as SampleResult };
    }
    const problem = (await response.json().catch(() => null)) as {
      title?: unknown;
    } | null;
    return {
      kind: "failed",
      status: response.status,
      title:
        typeof problem?.title === "string"
          ? problem.title
          : response.statusText,
    };
  } catch {
    // The error text is never kept: it could carry request details.
    return { kind: "failed", status: 0, title: "Falha de rede" };
  }
}

// Sends the PDFs one at a time, in alphabetical order, and returns the report.
export async function runSampleReport(deps: SampleReportDeps): Promise<string> {
  const token = await signIn(deps);
  const names = (await deps.folder.list())
    .filter((name) => name.toLowerCase().endsWith(".pdf"))
    .sort((a, b) => a.localeCompare(b));

  const entries: ReportEntry[] = [];
  for (const name of names) {
    const startedAt = deps.now();
    const outcome = await triageFile(deps, token, name);
    entries.push({ file: name, durationMs: deps.now() - startedAt, outcome });
  }
  return buildReport(entries);
}
