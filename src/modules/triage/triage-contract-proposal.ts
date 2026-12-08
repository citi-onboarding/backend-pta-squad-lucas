import {
  formatDay,
  noticeDeadline,
} from "../../shared/contracts/contract-days.js";
import type { CustomerDecision } from "./triage-customer-decision.js";

// What the agent read from a contract, copied exactly as written. It is
// untrusted text: code converts and calculates every value from it (RN-19).
export interface AmendmentReading {
  signingDate: string | null;
  end: string | null;
  minMonthlyVolume: string | null;
}

export interface ContractReading {
  number: string | null;
  customerName: string | null;
  customerCnpj: string | null;
  signingDate: string | null;
  start: string | null;
  end: string | null;
  term: string | null;
  noticePeriod: string | null;
  paymentTerms: string | null;
  minMonthlyVolume: string | null;
  renewal: string | null;
  statesAutomaticRenewal: boolean;
  amendments: AmendmentReading[];
}

export type ProposalField =
  | "number"
  | "customer"
  | "startDate"
  | "endDate"
  | "noticeDays"
  | "paymentTerms"
  | "minVolumeCents";

export type ProposalWarningCode =
  | "missing"
  | "not_converted"
  | "end_date_from_term"
  | "start_date_from_signing"
  | "amendment_applied"
  | "amendment_order_uncertain"
  | "end_before_start";

export interface ProposalWarning {
  code: ProposalWarningCode;
  field: ProposalField | null;
}

export interface ProposedContract {
  number: string | null;
  customer: CustomerDecision;
  startDate: string | null;
  endDate: string | null;
  noticeDays: number | null;
  noticeDeadline: string | null;
  autoRenew: boolean;
  hasAmendment: boolean;
  paymentTerms: string | null;
  minVolumeCents: number | null;
}

export interface ContractProposal {
  asWritten: ContractReading;
  proposed: ProposedContract;
  warnings: ProposalWarning[];
}

const NUMBER_WORDS: Readonly<Record<string, number>> = {
  um: 1,
  uma: 1,
  dois: 2,
  duas: 2,
  tres: 3,
  quatro: 4,
  cinco: 5,
  seis: 6,
  sete: 7,
  oito: 8,
  nove: 9,
  dez: 10,
  onze: 11,
  doze: 12,
  treze: 13,
  quatorze: 14,
  catorze: 14,
  quinze: 15,
  dezesseis: 16,
  dezessete: 17,
  dezoito: 18,
  dezenove: 19,
  vinte: 20,
  trinta: 30,
  quarenta: 40,
  cinquenta: 50,
  sessenta: 60,
  setenta: 70,
  oitenta: 80,
  noventa: 90,
  cem: 100,
  cento: 100,
  duzentos: 200,
  trezentos: 300,
  quatrocentos: 400,
  quinhentos: 500,
  seiscentos: 600,
  setecentos: 700,
  oitocentos: 800,
  novecentos: 900,
  mil: 1000,
};

const MONTHS: Readonly<Record<string, number>> = {
  janeiro: 1,
  fevereiro: 2,
  marco: 3,
  abril: 4,
  maio: 5,
  junho: 6,
  julho: 7,
  agosto: 8,
  setembro: 9,
  outubro: 10,
  novembro: 11,
  dezembro: 12,
};

// Lower case without accents; ordinal marks (º, °, ª) are kept.
function normalize(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

function tokenize(text: string): string[] {
  return normalize(text)
    .split(/[^a-z0-9º°ª]+/)
    .filter((token) => token !== "");
}

function isNumberWord(token: string): boolean {
  return token in NUMBER_WORDS || token === "e";
}

function numberFromWords(tokens: string[]): number | null {
  if (!tokens.every(isNumberWord) || !tokens.some((t) => t !== "e")) {
    return null;
  }
  let total = 0;
  let current = 0;
  for (const token of tokens) {
    if (token === "e") continue;
    if (token === "mil") {
      total += (current === 0 ? 1 : current) * 1000;
      current = 0;
    } else {
      current += NUMBER_WORDS[token] ?? 0;
    }
  }
  return total + current;
}

export function parseNumberWords(text: string): number | null {
  return numberFromWords(tokenize(text));
}

// A calendar day that exists, as local midnight (ADR-0007), or null.
function calendarDay(year: number, month: number, date: number): Date | null {
  const day = new Date(year, month - 1, date);
  const exists =
    day.getFullYear() === year &&
    day.getMonth() === month - 1 &&
    day.getDate() === date;
  return exists ? day : null;
}

const DAY_DIGITS = /^(\d{1,2})[oº°ª]?$/;
const NUMERIC_DATE = /(?<!\d)(\d{1,2})[/.-](\d{1,2})[/.-](\d+)(?!\d)/g;

function writtenDay(tokens: string[], monthIndex: number): number | null {
  const previous = tokens[monthIndex - 2];
  if (previous === undefined) return null;
  const digits = DAY_DIGITS.exec(previous);
  if (digits) return Number(digits[1]);
  if (previous === "primeiro") return 1;
  let start = monthIndex - 2;
  while (start > 0 && isNumberWord(tokens[start - 1] ?? "")) start -= 1;
  return numberFromWords(tokens.slice(start, monthIndex - 1));
}

function writtenYear(tokens: string[], monthIndex: number): number | null {
  const next = tokens[monthIndex + 2];
  if (next === undefined) return null;
  if (/^\d+$/.test(next)) return next.length === 4 ? Number(next) : null;
  let end = monthIndex + 2;
  while (end < tokens.length && isNumberWord(tokens[end] ?? "")) end += 1;
  return numberFromWords(tokens.slice(monthIndex + 2, end));
}

// Converts a text holding exactly one date, written with digits (day first) or
// as "<day> de <month> de <year>" with digits, ordinals, or Portuguese words.
export function parseWrittenDate(text: string | null): Date | null {
  if (text === null) return null;
  const found: (Date | null)[] = [];

  for (const match of normalize(text).matchAll(NUMERIC_DATE)) {
    const [, day, month, year] = match;
    found.push(
      year?.length === 4
        ? calendarDay(Number(year), Number(month), Number(day))
        : null,
    );
  }

  const tokens = tokenize(text);
  tokens.forEach((token, index) => {
    const month = MONTHS[token];
    if (
      month === undefined ||
      tokens[index - 1] !== "de" ||
      tokens[index + 1] !== "de"
    ) {
      return;
    }
    const day = writtenDay(tokens, index);
    const year = writtenYear(tokens, index);
    found.push(
      day === null || year === null ? null : calendarDay(year, month, day),
    );
  });

  return found.length === 1 ? (found[0] ?? null) : null;
}

// The one place that knows how a term in months ends: the day before the
// anniversary. The anniversary is the same day number `months` later or, when
// that day does not exist, the first day of the following month (Código Civil,
// art. 132, § 3).
export function endDateFromTerm(anchor: Date, months: number): Date {
  const year = anchor.getFullYear();
  const month = anchor.getMonth() + months;
  const sameDay = new Date(year, month, anchor.getDate());
  const anniversary =
    sameDay.getDate() === anchor.getDate()
      ? sameDay
      : new Date(year, month + 1, 1);
  return new Date(
    anniversary.getFullYear(),
    anniversary.getMonth(),
    anniversary.getDate() - 1,
  );
}

// The number written right before the single unit word of the text, in digits
// (preferred, as in "12 (doze) meses") or in words.
function quantityBefore(
  text: string,
  units: Readonly<Record<string, number>>,
): number | null {
  const tokens = tokenize(text);
  const positions = tokens.flatMap((token, index) =>
    token in units ? [index] : [],
  );
  const position = positions[0];
  if (positions.length !== 1 || position === undefined) return null;

  let start = position;
  while (start > 0 && isNumberWord(tokens[start - 1] ?? "")) start -= 1;
  const before = tokens[start - 1];
  const factor = units[tokens[position] ?? ""] ?? 1;
  if (before !== undefined && /^\d+$/.test(before)) {
    return Number(before) * factor;
  }
  const words = numberFromWords(tokens.slice(start, position));
  return words === null ? null : words * factor;
}

// Above these, a quantity is a misreading, and the dates it would give cannot
// be represented.
const MAX_TERM_MONTHS = 1200;
const MAX_NOTICE_DAYS = 3650;

function withinLimit(quantity: number | null, limit: number): number | null {
  return quantity !== null && quantity <= limit ? quantity : null;
}

export function parseTermMonths(text: string): number | null {
  return withinLimit(
    quantityBefore(text, { mes: 1, meses: 1, ano: 12, anos: 12 }),
    MAX_TERM_MONTHS,
  );
}

export function parseNoticeDays(text: string): number | null {
  return withinLimit(
    quantityBefore(text, { dia: 1, dias: 1 }),
    MAX_NOTICE_DAYS,
  );
}

// The `Int` column of `contracts.min_volume_cents`.
const MAX_CENTS = 2_147_483_647;
const BRAZILIAN_AMOUNT = /^(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{2}))?$/;
const SCALE_WORD = /^\s*(?:mil|milh(?:ão|ao|ões|oes)|bilh(?:ão|ao|ões|oes))\b/;
const AMOUNT_AFTER_REAIS = /r\$\s*([\d.,]*\d)/g;
const ANY_NUMBER = /\d[\d.,]*\d|\d/g;

// The amount in digits in the Brazilian format, in cents: the one right after
// "R$", or the only number of a text without "R$". A scale word, another
// format, or two different amounts leave it unconverted rather than wrong.
export function parseAmountCents(text: string): number | null {
  const lower = text.toLowerCase();
  const pattern = lower.includes("r$") ? AMOUNT_AFTER_REAIS : ANY_NUMBER;
  const amounts = new Set<number>();
  for (const match of lower.matchAll(pattern)) {
    const written = match[1] ?? match[0];
    const amount = BRAZILIAN_AMOUNT.exec(written);
    const after = lower.slice(match.index + match[0].length);
    if (amount === null || SCALE_WORD.test(after)) return null;
    const units = Number((amount[1] ?? "").replace(/\./g, ""));
    amounts.add(units * 100 + Number(amount[2] ?? "0"));
  }
  const [cents] = amounts;
  return amounts.size === 1 && cents !== undefined && cents <= MAX_CENTS
    ? cents
    : null;
}

function clean(text: string | null): string | null {
  if (text === null) return null;
  const collapsed = text.replace(/\s+/g, " ").trim();
  return collapsed === "" ? null : collapsed;
}

const FIELD_ORDER: (ProposalField | null)[] = [
  "number",
  "customer",
  "startDate",
  "endDate",
  "noticeDays",
  "paymentTerms",
  "minVolumeCents",
  null,
];

const CODE_ORDER: ProposalWarningCode[] = [
  "missing",
  "not_converted",
  "end_date_from_term",
  "start_date_from_signing",
  "amendment_applied",
  "amendment_order_uncertain",
  "end_before_start",
];

function compareWarnings(a: ProposalWarning, b: ProposalWarning): number {
  return (
    FIELD_ORDER.indexOf(a.field) - FIELD_ORDER.indexOf(b.field) ||
    CODE_ORDER.indexOf(a.code) - CODE_ORDER.indexOf(b.code)
  );
}

// The amendments from oldest to most recent: by signing date, or by document
// order when two or more cannot be told apart.
function orderAmendments(amendments: AmendmentReading[]): {
  ordered: AmendmentReading[];
  uncertain: boolean;
} {
  const dated = amendments.map((amendment) => ({
    amendment,
    signed: parseWrittenDate(amendment.signingDate),
  }));
  const times = dated.map(({ signed }) => signed?.getTime());
  const uncertain =
    amendments.length >= 2 &&
    (times.includes(undefined) || new Set(times).size !== times.length);
  if (uncertain) return { ordered: amendments, uncertain };
  const ordered = [...dated]
    .sort((a, b) => (a.signed?.getTime() ?? 0) - (b.signed?.getTime() ?? 0))
    .map(({ amendment }) => amendment);
  return { ordered, uncertain };
}

function latestStated(
  amendments: AmendmentReading[],
  pick: (amendment: AmendmentReading) => string | null,
): string | null {
  for (const amendment of [...amendments].reverse()) {
    const value = clean(pick(amendment));
    if (value !== null) return value;
  }
  return null;
}

type Warn = (code: ProposalWarningCode, field: ProposalField | null) => void;

// A stated text converted by `convert`: missing when not stated, not converted
// when stated but unreadable.
function convertStated<T>(
  text: string | null,
  field: ProposalField,
  convert: (text: string) => T | null,
  warn: Warn,
): T | null {
  if (text === null) {
    warn("missing", field);
    return null;
  }
  const value = convert(text);
  if (value === null) warn("not_converted", field);
  return value;
}

interface Term {
  startDate: Date | null;
  endDate: Date | null;
}

// Start and end dates. The end comes from the latest amendment that states one,
// else from the stated end, else from the term anchored on the start or, when
// no start is stated, on the signing date.
function proposeTerm(
  reading: ContractReading,
  amendments: AmendmentReading[],
  warn: Warn,
): Term {
  const startText = clean(reading.start);
  let startDate: Date | null = null;
  if (startText !== null) {
    startDate = convertStated(startText, "startDate", parseWrittenDate, warn);
  }

  const amendmentEnd = latestStated(amendments, (a) => a.end);
  const endText = clean(reading.end);
  const termText = clean(reading.term);
  let endDate: Date | null = null;

  if (amendmentEnd !== null) {
    endDate = convertStated(amendmentEnd, "endDate", parseWrittenDate, warn);
    if (endDate !== null) warn("amendment_applied", "endDate");
  } else if (endText !== null || termText === null) {
    endDate = convertStated(endText, "endDate", parseWrittenDate, warn);
  } else {
    if (startText === null) {
      startDate = parseWrittenDate(reading.signingDate);
      if (startDate !== null) warn("start_date_from_signing", "startDate");
    }
    const months = parseTermMonths(termText);
    if (startDate === null || months === null) {
      warn("not_converted", "endDate");
    } else {
      endDate = endDateFromTerm(startDate, months);
      warn("end_date_from_term", "endDate");
    }
  }

  if (startText === null && startDate === null) warn("missing", "startDate");
  if (startDate !== null && endDate !== null && endDate < startDate) {
    warn("end_before_start", "endDate");
  }
  return { startDate, endDate };
}

// The latest amendment that states a minimum volume wins over the original.
function proposeMinVolume(
  reading: ContractReading,
  amendments: AmendmentReading[],
  warn: Warn,
): number | null {
  const amendmentVolume = latestStated(amendments, (a) => a.minMonthlyVolume);
  const text = amendmentVolume ?? clean(reading.minMonthlyVolume);
  const cents = convertStated(text, "minVolumeCents", parseAmountCents, warn);
  if (cents !== null && amendmentVolume !== null) {
    warn("amendment_applied", "minVolumeCents");
  }
  return cents;
}

function formatOrNull(day: Date | null): string | null {
  return day === null ? null : formatDay(day);
}

export function buildContractProposal(
  reading: ContractReading,
  customer: CustomerDecision,
): ContractProposal {
  const warnings: ProposalWarning[] = [];
  const warn: Warn = (code, field) => {
    warnings.push({ code, field });
  };

  const number = clean(reading.number);
  if (number === null) warn("missing", "number");
  if (
    clean(reading.customerCnpj) === null &&
    clean(reading.customerName) === null
  ) {
    warn("missing", "customer");
  }

  const { ordered, uncertain } = orderAmendments(reading.amendments);
  if (uncertain) warn("amendment_order_uncertain", null);

  const { startDate, endDate } = proposeTerm(reading, ordered, warn);
  const noticeDays = convertStated(
    clean(reading.noticePeriod),
    "noticeDays",
    parseNoticeDays,
    warn,
  );
  const paymentTerms = clean(reading.paymentTerms);
  if (paymentTerms === null) warn("missing", "paymentTerms");
  const minVolumeCents = proposeMinVolume(reading, ordered, warn);

  return {
    asWritten: reading,
    proposed: {
      number,
      customer,
      startDate: formatOrNull(startDate),
      endDate: formatOrNull(endDate),
      noticeDays,
      noticeDeadline:
        endDate === null || noticeDays === null
          ? null
          : formatDay(noticeDeadline(endDate, noticeDays)),
      // Reported automatic renewal counts only with the clause that states it.
      autoRenew:
        reading.statesAutomaticRenewal && clean(reading.renewal) !== null,
      hasAmendment: reading.amendments.length > 0,
      paymentTerms,
      minVolumeCents,
    },
    warnings: warnings.sort(compareWarnings),
  };
}
