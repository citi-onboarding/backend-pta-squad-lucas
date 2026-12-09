// Local tool, never run in CI: a simulated triage model that answers with
// readings transcribed from sample PDFs, so the real API can be exercised with
// no provider, no key, and no network. The readings live outside the repository.
import { createHash } from "node:crypto";

import { z } from "zod";

import type {
  AgentModelClient,
  ModelRequest,
  ModelResponse,
} from "../src/modules/triage/triage.agent.js";
import { orderLineReadingSchema } from "../src/modules/triage/triage-order-draft.js";
import { contractReadingAnswerSchema } from "../src/modules/triage/triage.schemas.js";

const MAX_ORDER_LINES = 100;
const NO_READING_REASON = "No simulated reading for this document.";

// The shape of the agent's final answer.
const readingSchema = z
  .object({
    classification: z.enum(["order", "contract", "other"]),
    reason: z.string().trim().min(1),
    cnpjs: z.array(z.string()),
    customerName: z.string().nullable(),
    notes: z.array(z.string()),
    contract: contractReadingAnswerSchema.nullish(),
    order: z
      .object({
        lines: z.array(orderLineReadingSchema).max(MAX_ORDER_LINES),
      })
      .optional(),
  })
  .refine((value) => value.classification !== "order" || value.order, {
    path: ["order"],
    message: "An order reading needs order.lines.",
  });

export type SimulatedReadingBody = z.infer<typeof readingSchema>;

export interface SimulatedReading {
  file: string;
  hash: string;
  reading: SimulatedReadingBody;
}

export interface SamplePdf {
  name: string;
  content: Buffer;
}

export function sha256Hex(content: Buffer): string {
  return createHash("sha256").update(content).digest("hex");
}

function readingNameOf(pdfName: string): string {
  return `${pdfName.replace(/\.pdf$/i, "")}.json`;
}

function parseReading(text: string): SimulatedReadingBody | null {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return null;
  }
  const parsed = readingSchema.safeParse(json);
  return parsed.success ? parsed.data : null;
}

// Pairs each PDF with its reading by the hash of its bytes. It refuses, naming
// the files, when two PDFs are the same, a reading is missing, or one is invalid.
export async function loadSimulatedReadings(options: {
  pdfs: SamplePdf[];
  readReading: (name: string) => Promise<string | null>;
}): Promise<SimulatedReading[]> {
  const seen = new Map<string, string>();
  for (const pdf of options.pdfs) {
    const hash = sha256Hex(pdf.content);
    const first = seen.get(hash);
    if (first !== undefined) {
      throw new Error(`${first} and ${pdf.name} have the same bytes.`);
    }
    seen.set(hash, pdf.name);
  }

  const readings: SimulatedReading[] = [];
  for (const pdf of options.pdfs) {
    const readingName = readingNameOf(pdf.name);
    const text = await options.readReading(readingName);
    if (text === null) {
      throw new Error(`No reading for ${pdf.name} (expected ${readingName}).`);
    }
    const reading = parseReading(text);
    if (reading === null) {
      throw new Error(`Invalid reading in ${readingName}.`);
    }
    readings.push({ file: pdf.name, hash: sha256Hex(pdf.content), reading });
  }
  return readings;
}

const UNKNOWN_READING = {
  classification: "other",
  reason: NO_READING_REASON,
  cnpjs: [],
  customerName: null,
  notes: [],
};

// A contract answer must carry its reading (S3-04). A transcription without it
// answers every value as not stated, so the proposal only warns.
const UNSTATED_CONTRACT = {
  number: null,
  customerName: null,
  customerCnpj: null,
  signingDate: null,
  start: null,
  end: null,
  term: null,
  noticePeriod: null,
  paymentTerms: null,
  minMonthlyVolume: null,
  renewal: null,
  statesAutomaticRenewal: false,
  amendments: [],
};

function withContractReading(
  reading: SimulatedReadingBody | typeof UNKNOWN_READING,
): object {
  return reading.classification === "contract" &&
    !("contract" in reading && reading.contract)
    ? { ...reading, contract: UNSTATED_CONTRACT }
    : reading;
}

function firstDocumentHash(request: ModelRequest): string | null {
  const first = request.messages.find((message) => message.role === "user");
  const document = first?.content.find((block) => block.type === "document");
  return document?.type === "document"
    ? sha256Hex(Buffer.from(document.data, "base64"))
    : null;
}

// Answers the reading of the document it is shown, as one text block and no
// tool call, or "other" for a document it does not know.
export function createSimulatedModelClient(
  readings: SimulatedReading[],
): AgentModelClient {
  const byHash = new Map(readings.map((item) => [item.hash, item.reading]));

  return {
    createMessage(request): Promise<ModelResponse> {
      if (request.signal.aborted) {
        const reason: unknown = request.signal.reason;
        return Promise.reject(
          reason instanceof Error ? reason : new Error("Aborted."),
        );
      }
      const hash = firstDocumentHash(request);
      const reading =
        (hash === null ? undefined : byHash.get(hash)) ?? UNKNOWN_READING;
      return Promise.resolve({
        content: [
          { type: "text", text: JSON.stringify(withContractReading(reading)) },
        ],
      });
    },
  };
}
