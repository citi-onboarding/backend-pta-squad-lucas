import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

// The six sample contracts, with only the texts that shape the dates.
const SAMPLES = [
  {
    signingDate: "Recife, 10 de dezembro de 2025.",
    start: null,
    end: null,
    term: "12 (doze) meses, contados da data de sua assinatura",
    noticePeriod: "15 (quinze) dias",
    amendments: [],
  },
  {
    signingDate: "Recife, 28 de outubro de 2025.",
    start: "1º de novembro de 2025",
    end: "31 de outubro de 2026",
    term: null,
    noticePeriod: "30 (trinta) dias",
    amendments: [],
  },
  {
    signingDate: "Recife, 24 de novembro de 2025.",
    start: "1º de dezembro de 2025",
    end: "30 de novembro de 2026",
    term: null,
    noticePeriod: "30 (trinta) dias",
    amendments: [],
  },
  {
    signingDate: "Recife, 10 de novembro de 2025.",
    start: "16 de novembro de 2025",
    end: "15 de novembro de 2026",
    term: null,
    noticePeriod: "30 (trinta) dias",
    amendments: [
      {
        signingDate: "Recife, 3 de novembro de 2026.",
        end: "15 de maio de 2027",
        minMonthlyVolume: "R$ 55.000,00 (cinquenta e cinco mil reais)",
      },
    ],
  },
  {
    signingDate: "Recife, 12 de janeiro de 2026.",
    start: "quinze de janeiro de dois mil e vinte e seis",
    end: "quatorze de janeiro de dois mil e vinte e sete",
    term: null,
    noticePeriod: "30 (trinta) dias",
    amendments: [],
  },
  {
    signingDate: "Recife, 20 de fevereiro de 2026.",
    start: "1º de março de 2026",
    end: "28 de fevereiro de 2027",
    term: null,
    noticePeriod: "60 (sessenta) dias",
    amendments: [],
  },
];

const BASE = {
  number: "CF-0000-000",
  customerName: "CLIENTE",
  customerCnpj: null,
  paymentTerms: "boleto bancário em 30 dias",
  minMonthlyVolume: "R$ 1.000,00",
  renewal: null,
  statesAutomaticRenewal: false,
};

const moduleUrl = new URL("./triage-contract-proposal.ts", import.meta.url)
  .href;

// Builds the proposals in a separate process, because a process reads its
// time zone once, at start-up.
const script = [
  `const { buildContractProposal } = await import(${JSON.stringify(moduleUrl)});`,
  "const samples = JSON.parse(process.env.SAMPLES);",
  "const dates = samples.map((sample) => {",
  "  const { proposed } = buildContractProposal(sample, null);",
  "  return [proposed.startDate, proposed.endDate, proposed.noticeDeadline];",
  "});",
  "process.stdout.write(JSON.stringify(dates));",
].join("\n");

function proposedDatesIn(timeZone: string): unknown {
  const output = execFileSync(
    process.execPath,
    ["--import", "tsx", "--input-type=module", "-e", script],
    {
      cwd: fileURLToPath(new URL("../../..", import.meta.url)),
      env: {
        ...process.env,
        TZ: timeZone,
        SAMPLES: JSON.stringify(
          SAMPLES.map((sample) => ({ ...BASE, ...sample })),
        ),
      },
      encoding: "utf8",
    },
  );
  return JSON.parse(output);
}

describe("contract proposal dates and the server time zone", () => {
  it(
    "proposes the same dates under UTC, America/Recife and Asia/Tokyo",
    { timeout: 60_000 },
    () => {
      const expected = [
        ["2025-12-10", "2026-12-09", "2026-11-24"],
        ["2025-11-01", "2026-10-31", "2026-10-01"],
        ["2025-12-01", "2026-11-30", "2026-10-31"],
        ["2025-11-16", "2027-05-15", "2027-04-15"],
        ["2026-01-15", "2027-01-14", "2026-12-15"],
        ["2026-03-01", "2027-02-28", "2026-12-30"],
      ];

      for (const timeZone of ["UTC", "America/Recife", "Asia/Tokyo"]) {
        expect(proposedDatesIn(timeZone), timeZone).toEqual(expected);
      }
    },
  );
});
