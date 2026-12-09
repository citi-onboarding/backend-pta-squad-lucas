import { describe, expect, it, vi } from "vitest";

import {
  buildReport,
  parseArguments,
  readReportSettings,
  runSampleReport,
  type ReportEntry,
  type SampleResult,
} from "./triage-sample-report-lib.js";

const PASSWORD = "SECRET-REPORT-PASSWORD";
const EMAIL = "reporter@example.test";
const TOKEN = "SECRET-ACCESS-TOKEN";

function line(overrides: Record<string, unknown> = {}) {
  return {
    asWritten: {
      code: null,
      description: "Disjuntor DIN monopolar 16A",
      quantity: "50",
      unit: "UN",
      unitPrice: null,
      excerpt: "Disjuntor DIN monopolar 16A 50 UN",
    },
    status: "linked",
    quantity: 50,
    printedUnitPriceCents: null,
    priceDiffers: false,
    candidates: [{ erpId: "P00014" }],
    ...overrides,
  };
}

function orderResult(overrides: Partial<SampleResult> = {}): SampleResult {
  return {
    classification: "order",
    customer: {
      outcome: "confirmed",
      match: { name: "Mercado Alfa" },
      options: [],
    },
    orderProposal: {
      lines: [
        line(),
        line({
          asWritten: {
            code: null,
            description: "Cabo flexível 2,5",
            quantity: "30",
            unit: "metros",
            unitPrice: null,
            excerpt: "x",
          },
          status: "unit_mismatch",
          quantity: null,
          candidates: [{ erpId: "P00002" }],
        }),
        line({
          asWritten: {
            code: null,
            description: "Cabo | flexível",
            quantity: "1",
            unit: null,
            unitPrice: null,
            excerpt: "x",
          },
          status: "needs_choice",
          candidates: [{ erpId: "P00001" }, { erpId: "P00003" }],
        }),
        line({
          asWritten: {
            code: null,
            description: "Motor",
            quantity: "2",
            unit: "UN",
            unitPrice: null,
            excerpt: "x",
          },
          status: "not_found",
          quantity: null,
          candidates: [],
        }),
        line({ status: "not_found", quantity: null, candidates: [] }),
      ],
      items: [{ needsSumConfirmation: true }, { needsSumConfirmation: false }],
      alerts: [
        { code: "overdue_receivables" },
        { code: "price_differs" },
        { code: "price_differs" },
      ],
    },
    ...overrides,
  };
}

function entry(
  file: string,
  overrides: Partial<ReportEntry> = {},
): ReportEntry {
  return {
    file,
    durationMs: 12_340,
    outcome: { kind: "ok", result: orderResult() },
    ...overrides,
  };
}

describe("the summary table", () => {
  const report = buildReport([entry("order-a.pdf")]);

  it("has the documented columns, ending with an empty Conferido column", () => {
    expect(report).toContain(
      "| Arquivo | Classificação | Cliente | Linhas | Ligadas | Para escolha | Para revisão | Somas a confirmar | Alertas | Tempo (s) | Conferido |",
    );
    const row = report
      .split("\n")
      .find((text) => text.startsWith("| order-a.pdf"));
    expect(row?.endsWith("|  |")).toBe(true);
  });

  it("counts lines, linked, to choose, for review by reason, and sums to confirm", () => {
    const row = report
      .split("\n")
      .find((text) => text.startsWith("| order-a.pdf"));
    expect(row).toContain("| order | confirmed: Mercado Alfa | 5 | 1 | 1 |");
    expect(row).toContain("not_found 2, unit_mismatch 1");
    expect(row).toContain("| 1 |");
  });

  it("lists each alert code once and gives the time in seconds", () => {
    const row = report
      .split("\n")
      .find((text) => text.startsWith("| order-a.pdf"));
    expect(row).toContain("overdue_receivables, price_differs");
    expect(row).not.toContain("price_differs, price_differs");
    expect(row).toContain("12.3");
  });

  it("names the customer outcome of a customer to be chosen and of none", () => {
    const choose = buildReport([
      entry("b.pdf", {
        outcome: {
          kind: "ok",
          result: orderResult({
            customer: {
              outcome: "needs_choice",
              match: null,
              options: [{ name: "Loja A" }, { name: "Loja B" }],
            },
          }),
        },
      }),
      entry("c.pdf", {
        outcome: {
          kind: "ok",
          result: orderResult({
            customer: { outcome: "not_found", match: null, options: [] },
          }),
        },
      }),
    ]);
    expect(choose).toContain("needs_choice: Loja A; Loja B");
    expect(choose).toContain("| not_found |");
  });

  it("shows a document that is not an order without line columns", () => {
    const report = buildReport([
      entry("contract.pdf", {
        outcome: {
          kind: "ok",
          result: orderResult({
            classification: "contract",
            orderProposal: null,
          }),
        },
      }),
    ]);
    const row = report
      .split("\n")
      .find((text) => text.startsWith("| contract.pdf"));
    expect(row).toContain("| contract |");
    expect(report).not.toContain("## contract.pdf");
  });

  it("escapes a pipe in any text so the table keeps its columns", () => {
    const report = buildReport([entry("weird|name.pdf")]);
    expect(report).toContain("weird\\|name.pdf");
    expect(report).toContain("Cabo \\| flexível");
  });
});

describe("the section of each order", () => {
  const report = buildReport([entry("order-a.pdf")]);

  it("has one section per order file with one row per line, in order", () => {
    expect(report).toContain("## order-a.pdf");
    const section = report.slice(report.indexOf("## order-a.pdf"));
    const first = section.indexOf("Disjuntor DIN monopolar 16A");
    const second = section.indexOf("Cabo flexível 2,5");
    expect(first).toBeGreaterThan(-1);
    expect(second).toBeGreaterThan(first);
  });

  it("shows the written quantity and unit, the status, and the linked code or candidates", () => {
    const section = report.slice(report.indexOf("## order-a.pdf"));
    expect(section).toContain(
      "| Disjuntor DIN monopolar 16A | 50 UN | linked | P00014 |",
    );
    expect(section).toContain(
      "| Cabo flexível 2,5 | 30 metros | unit_mismatch | P00002 |",
    );
    expect(section).toContain("needs_choice | P00001, P00003 |");
    expect(section).toContain("| Motor | 2 UN | not_found | — |");
  });
});

describe("the failures", () => {
  it("lists each failed file with the HTTP status and the problem title, and keeps the others", () => {
    const report = buildReport([
      entry("a.pdf"),
      entry("b.pdf", {
        outcome: { kind: "failed", status: 502, title: "Bad Gateway" },
      }),
      entry("c.pdf"),
    ]);
    expect(report).toContain("## Falhas");
    expect(report).toContain("b.pdf: HTTP 502, Bad Gateway");
    expect(report).toContain("## a.pdf");
    expect(report).toContain("## c.pdf");
    const row = report.split("\n").find((text) => text.startsWith("| b.pdf"));
    expect(row).toContain("falhou");
  });

  it("has no failures section when every file worked", () => {
    expect(buildReport([entry("a.pdf")])).not.toContain("## Falhas");
  });
});

describe("the arguments and the environment", () => {
  it("reads the folder and an optional output file", () => {
    expect(parseArguments(["samples"])).toEqual({
      folder: "samples",
      out: null,
    });
    expect(parseArguments(["samples", "--out", "r.md"])).toEqual({
      folder: "samples",
      out: "r.md",
    });
  });

  it.each([[[]], [["--out", "r.md"]], [["a", "b"]], [["a", "--out"]]])(
    "refuses the arguments %j",
    (argv) => {
      expect(() => parseArguments(argv)).toThrow();
    },
  );

  it("reads the settings, with the local API as the default address", () => {
    expect(
      readReportSettings({
        TRIAGE_REPORT_EMAIL: EMAIL,
        TRIAGE_REPORT_PASSWORD: PASSWORD,
      }),
    ).toEqual({
      email: EMAIL,
      password: PASSWORD,
      baseUrl: "http://localhost:3000",
    });
    expect(
      readReportSettings({
        TRIAGE_REPORT_EMAIL: EMAIL,
        TRIAGE_REPORT_PASSWORD: PASSWORD,
        TRIAGE_REPORT_BASE_URL: "http://api.test:4000",
      }).baseUrl,
    ).toBe("http://api.test:4000");
  });

  it("names the missing variable without printing any value", () => {
    expect(() => readReportSettings({ TRIAGE_REPORT_EMAIL: EMAIL })).toThrow(
      "TRIAGE_REPORT_PASSWORD",
    );
    try {
      readReportSettings({ TRIAGE_REPORT_PASSWORD: PASSWORD });
    } catch (error) {
      expect((error as Error).message).toContain("TRIAGE_REPORT_EMAIL");
      expect((error as Error).message).not.toContain(PASSWORD);
    }
  });
});

describe("the flow with a simulated server and folder", () => {
  const settings = {
    email: EMAIL,
    password: PASSWORD,
    baseUrl: "http://api.test",
  };

  function jsonResponse(body: unknown, status = 200) {
    return new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  }

  function setup(options: { failing?: string[] } = {}) {
    const triaged: string[] = [];
    const calls: { url: string; init: RequestInit | undefined }[] = [];
    const fetchSimulated = vi.fn((url: string, init?: RequestInit) => {
      const address = url;
      calls.push({ url: address, init });
      if (address.endsWith("/api/v1/auth/login")) {
        return Promise.resolve(jsonResponse({ accessToken: TOKEN }));
      }
      const form = init?.body as FormData;
      const file = form.get("file") as File;
      triaged.push(file.name);
      if (options.failing?.includes(file.name) === true) {
        return Promise.resolve(
          jsonResponse({ title: "Bad Gateway", status: 502 }, 502),
        );
      }
      return Promise.resolve(jsonResponse(orderResult()));
    });
    const folder = {
      list: () =>
        Promise.resolve(["b.pdf", "notes.txt", "a.PDF", "c.pdf", "img.png"]),
      read: (name: string) => Promise.resolve(Buffer.from(`%PDF-1.4 ${name}`)),
    };
    let clock = 0;
    return {
      triaged,
      calls,
      fetchSimulated,
      folder,
      now: () => (clock += 1500),
    };
  }

  it("signs in once, sends only the PDFs in alphabetical order, one at a time, with the token", async () => {
    const world = setup();

    await runSampleReport({
      ...settings,
      folder: world.folder,
      fetch: world.fetchSimulated,
      now: world.now,
    });

    expect(world.calls[0]?.url).toBe("http://api.test/api/v1/auth/login");
    expect(JSON.parse(world.calls[0]?.init?.body as string)).toMatchObject({
      email: EMAIL,
      password: PASSWORD,
    });
    expect(world.triaged).toEqual(["a.PDF", "b.pdf", "c.pdf"]);
    for (const call of world.calls.slice(1)) {
      expect(call.url).toBe("http://api.test/api/v1/triage");
      expect(call.init?.method).toBe("POST");
      expect((call.init?.headers as Record<string, string>).Authorization).toBe(
        `Bearer ${TOKEN}`,
      );
    }
  });

  it("does not stop at a failed file and reports it", async () => {
    const world = setup({ failing: ["b.pdf"] });

    const report = await runSampleReport({
      ...settings,
      folder: world.folder,
      fetch: world.fetchSimulated,
      now: world.now,
    });

    expect(world.triaged).toEqual(["a.PDF", "b.pdf", "c.pdf"]);
    expect(report).toContain("b.pdf: HTTP 502, Bad Gateway");
    expect(report).toContain("## c.pdf");
  });

  it("measures the duration of each file with the injected clock", async () => {
    const world = setup();

    const report = await runSampleReport({
      ...settings,
      folder: world.folder,
      fetch: world.fetchSimulated,
      now: world.now,
    });

    expect(report).toContain("| 1.5 |");
  });

  it("reports a network failure of one file and goes on", async () => {
    const world = setup();
    let sent = 0;
    const flaky = vi.fn((url: string, init?: RequestInit) => {
      if (url.endsWith("/triage")) {
        sent += 1;
        if (sent === 2) {
          return Promise.reject(new Error(`connect failed with ${PASSWORD}`));
        }
      }
      return world.fetchSimulated(url, init);
    });

    const report = await runSampleReport({
      ...settings,
      folder: world.folder,
      fetch: flaky,
      now: world.now,
    });

    expect(report).toContain("## Falhas");
    expect(report).toContain("## c.pdf");
    expect(report).not.toContain(PASSWORD);
  });

  it("never writes the password or the token in the report", async () => {
    const world = setup();

    const report = await runSampleReport({
      ...settings,
      folder: world.folder,
      fetch: world.fetchSimulated,
      now: world.now,
    });

    expect(report).not.toContain(PASSWORD);
    expect(report).not.toContain(TOKEN);
    expect(report).not.toContain(EMAIL);
  });

  it("stops with a message that holds no credential when the sign-in fails", async () => {
    const world = setup();
    const refusing = vi.fn(() =>
      Promise.resolve(jsonResponse({ title: "Unauthorized" }, 401)),
    );

    const failure = runSampleReport({
      ...settings,
      folder: world.folder,
      fetch: refusing,
      now: world.now,
    });

    await expect(failure).rejects.toThrow(/sign-in/i);
    await failure.catch((error: unknown) => {
      const message = error instanceof Error ? error.message : "";
      expect(message).not.toContain(PASSWORD);
      expect(message).not.toContain(EMAIL);
    });
    expect(refusing).toHaveBeenCalledTimes(1);
  });
});
