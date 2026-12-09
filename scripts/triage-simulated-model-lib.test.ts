import { createHash } from "node:crypto";

import { describe, expect, it, vi } from "vitest";

import {
  runTriageAgent,
  type ModelMessage,
  type ModelRequest,
} from "../src/modules/triage/triage.agent.js";
import {
  createTriageTools,
  type TriageReadRepository,
} from "../src/modules/triage/triage.tools.js";
import {
  createSimulatedModelClient,
  loadSimulatedReadings,
  sha256Hex,
} from "./triage-simulated-model-lib.js";

const pdfA = Buffer.from("%PDF-1.4 content of A");
const pdfB = Buffer.from("%PDF-1.4 content of B");
const unknownPdf = Buffer.from("%PDF-1.4 nobody transcribed this one");

const readingA = {
  classification: "order",
  reason: "Pedido de compra.",
  cnpjs: [],
  customerName: null,
  notes: [],
  order: {
    lines: [
      {
        code: "P00014",
        description: "Disjuntor DIN monopolar 16A",
        quantity: "50",
        unit: "UN",
        unitPrice: "R$ 18,90",
        excerpt: "P00014 Disjuntor DIN monopolar 16A 50 UN R$ 18,90",
      },
    ],
  },
};
const readingB = {
  classification: "contract",
  reason: "Contrato.",
  cnpjs: [],
  customerName: null,
  notes: [],
};

function readingsFolder(files: Record<string, string>) {
  return vi.fn((name: string) => Promise.resolve(files[name] ?? null));
}

async function loaded() {
  return loadSimulatedReadings({
    pdfs: [
      { name: "a.pdf", content: pdfA },
      { name: "b.PDF", content: pdfB },
    ],
    readReading: readingsFolder({
      "a.json": JSON.stringify(readingA),
      "b.json": JSON.stringify(readingB),
    }),
  });
}

function requestFor(
  content: Buffer | null,
  signal: AbortSignal = new AbortController().signal,
): ModelRequest {
  const first: ModelMessage = {
    role: "user",
    content: [
      ...(content === null
        ? []
        : [
            {
              type: "document" as const,
              mediaType: "application/pdf" as const,
              data: content.toString("base64"),
            },
          ]),
      { type: "text", text: "Triage the attached document." },
    ],
  };
  return { system: "SYSTEM", messages: [first], tools: [], signal };
}

describe("the readings paired with the PDFs", () => {
  it("pairs each PDF with the reading named like it, by the hash of its bytes", async () => {
    const readReading = readingsFolder({
      "a.json": JSON.stringify(readingA),
      "b.json": JSON.stringify(readingB),
    });

    const readings = await loadSimulatedReadings({
      pdfs: [
        { name: "a.pdf", content: pdfA },
        { name: "b.PDF", content: pdfB },
      ],
      readReading,
    });

    expect(readReading).toHaveBeenCalledWith("a.json");
    expect(readReading).toHaveBeenCalledWith("b.json");
    expect(readings.map((item) => item.file)).toEqual(["a.pdf", "b.PDF"]);
    expect(readings.map((item) => item.hash)).toEqual([
      createHash("sha256").update(pdfA).digest("hex"),
      createHash("sha256").update(pdfB).digest("hex"),
    ]);
    expect(readings[0]?.reading).toMatchObject({ classification: "order" });
  });

  it("hashes the bytes with SHA-256 in hexadecimal", () => {
    expect(sha256Hex(pdfA)).toBe(
      createHash("sha256").update(pdfA).digest("hex"),
    );
  });

  it("refuses to start when a PDF has no reading, naming the file", async () => {
    const failure = loadSimulatedReadings({
      pdfs: [
        { name: "a.pdf", content: pdfA },
        { name: "missing.pdf", content: pdfB },
      ],
      readReading: readingsFolder({ "a.json": JSON.stringify(readingA) }),
    });

    await expect(failure).rejects.toThrow("missing.pdf");
    await expect(failure).rejects.toThrow("missing.json");
  });

  it("refuses to start when two PDFs have the same bytes, naming both files", async () => {
    const failure = loadSimulatedReadings({
      pdfs: [
        { name: "first.pdf", content: pdfA },
        { name: "second.pdf", content: Buffer.from(pdfA) },
      ],
      readReading: readingsFolder({
        "first.json": JSON.stringify(readingA),
        "second.json": JSON.stringify(readingA),
      }),
    });

    await expect(failure).rejects.toThrow("first.pdf");
    await expect(failure).rejects.toThrow("second.pdf");
  });

  it("names the reading after the PDF without its extension, keeping the spelling", async () => {
    const readReading = readingsFolder({
      "Cliente Alfa.json": JSON.stringify(readingA),
    });

    await loadSimulatedReadings({
      pdfs: [{ name: "Cliente Alfa.PDF", content: pdfA }],
      readReading,
    });

    expect(readReading).toHaveBeenCalledWith("Cliente Alfa.json");
  });

  it.each([
    ["text that is not JSON", "not json at all"],
    [
      "an unknown classification",
      JSON.stringify({ ...readingB, classification: "invoice" }),
    ],
    ["a missing reason", JSON.stringify({ ...readingB, reason: undefined })],
    [
      "an order without lines",
      JSON.stringify({ ...readingB, classification: "order" }),
    ],
    [
      "a line with an empty description",
      JSON.stringify({
        ...readingA,
        order: { lines: [{ ...readingA.order.lines[0], description: "" }] },
      }),
    ],
  ])(
    "refuses to start on a reading with %s, naming the file",
    async (_label, text) => {
      const failure = loadSimulatedReadings({
        pdfs: [{ name: "broken.pdf", content: pdfA }],
        readReading: readingsFolder({ "broken.json": text }),
      });

      await expect(failure).rejects.toThrow("broken.json");
    },
  );
});

describe("the simulated model client", () => {
  it("answers the reading of a known document as one text block, calling no tool", async () => {
    const client = createSimulatedModelClient(await loaded());

    const response = await client.createMessage(requestFor(pdfA));

    expect(response.content).toHaveLength(1);
    expect(response.content[0]).toEqual({
      type: "text",
      text: expect.any(String) as unknown,
    });
    const block = response.content[0];
    expect(block?.type).toBe("text");
    expect(JSON.parse(block?.type === "text" ? block.text : "")).toEqual(
      readingA,
    );
  });

  it("answers the reading that belongs to each document", async () => {
    const client = createSimulatedModelClient(await loaded());

    const response = await client.createMessage(requestFor(pdfB));

    const block = response.content[0];
    expect(JSON.parse(block?.type === "text" ? block.text : "")).toMatchObject({
      classification: "contract",
    });
  });

  it("answers other, with the fixed reason, for a document it does not know", async () => {
    const client = createSimulatedModelClient(await loaded());

    const response = await client.createMessage(requestFor(unknownPdf));

    const block = response.content[0];
    expect(JSON.parse(block?.type === "text" ? block.text : "")).toEqual({
      classification: "other",
      reason: "No simulated reading for this document.",
      cnpjs: [],
      customerName: null,
      notes: [],
    });
  });

  it("answers other when the request carries no document", async () => {
    const client = createSimulatedModelClient(await loaded());

    const response = await client.createMessage(requestFor(null));

    const block = response.content[0];
    expect(JSON.parse(block?.type === "text" ? block.text : "")).toMatchObject({
      classification: "other",
    });
  });

  it("reads the document of the first user message, not of a later one", async () => {
    const client = createSimulatedModelClient(await loaded());
    const request = requestFor(pdfA);
    request.messages.push(
      { role: "assistant", content: [{ type: "text", text: "feedback" }] },
      {
        role: "user",
        content: [
          {
            type: "document",
            mediaType: "application/pdf",
            data: pdfB.toString("base64"),
          },
        ],
      },
    );

    const response = await client.createMessage(request);

    const block = response.content[0];
    expect(JSON.parse(block?.type === "text" ? block.text : "")).toMatchObject({
      classification: "order",
    });
  });

  it("stops with the reason of the signal when it is already aborted", async () => {
    const client = createSimulatedModelClient(await loaded());
    const controller = new AbortController();
    controller.abort(new Error("deadline"));

    await expect(
      client.createMessage(requestFor(pdfA, controller.signal)),
    ).rejects.toThrow("deadline");
  });
});

describe("the readings go through the real triage agent", () => {
  function repository() {
    return {
      findCustomers: vi.fn(() => Promise.resolve([])),
      listReceivables: vi.fn(() => Promise.resolve([])),
      listProducts: vi.fn(() => Promise.resolve([])),
      listContracts: vi.fn(() => Promise.resolve([])),
      listCatalog: vi.fn(() =>
        Promise.resolve([
          {
            id: "prod-14",
            erpId: "P00014",
            description: "Disjuntor DIN monopolar 16A",
            unit: "UN",
            listPriceCents: 1890,
            active: true,
          },
        ]),
      ),
      readCustomerChecks: vi.fn(() => Promise.resolve([])),
    } satisfies TriageReadRepository;
  }

  async function triage(pdf: Buffer) {
    const reads = repository();
    const model = createSimulatedModelClient(await loaded());
    return runTriageAgent({
      pdf,
      model,
      tools: createTriageTools(reads),
      customers: {
        findByCnpjs: () => Promise.resolve([]),
        findNameCandidates: () => Promise.resolve([]),
      },
      orderReads: reads,
      now: () => new Date("2026-12-07T15:00:00Z"),
    });
  }

  it("turns the reading of an order into an order proposal", async () => {
    const result = await triage(pdfA);

    expect(result.classification).toBe("order");
    expect(result.orderProposal?.lines[0]).toMatchObject({
      status: "linked",
      quantity: 50,
    });
    expect(result.orderProposal?.items).toMatchObject([
      { erpId: "P00014", subtotalCents: 94500 },
    ]);
  });

  it("gives a contract reading no order proposal", async () => {
    const result = await triage(pdfB);

    expect(result.classification).toBe("contract");
    expect(result.orderProposal).toBeNull();
  });

  it("classifies an unknown document as other", async () => {
    const result = await triage(unknownPdf);

    expect(result.classification).toBe("other");
    expect(result.reason).toBe("No simulated reading for this document.");
    expect(result.orderProposal).toBeNull();
  });
});
