const FIRST_DIGIT_WEIGHTS = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
const SECOND_DIGIT_WEIGHTS = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];

function checkDigit(digits: number[], weights: number[]): number {
  const sum = weights.reduce(
    (total, weight, index) => total + weight * (digits[index] ?? 0),
    0,
  );
  const remainder = sum % 11;
  return remainder < 2 ? 0 : 11 - remainder;
}

// Returns the 14 digits of a valid CNPJ, or null when the value is not one.
// Punctuation and spaces are ignored; letters, wrong length, equal-digit
// sequences (such as all zeros), and wrong check digits are rejected.
export function normalizeCnpj(raw: string): string | null {
  const digits = raw.replace(/[.\-/\s]/g, "");

  if (!/^\d{14}$/.test(digits) || /^(\d)\1{13}$/.test(digits)) {
    return null;
  }

  const numbers = digits.split("").map(Number);
  const first = checkDigit(numbers.slice(0, 12), FIRST_DIGIT_WEIGHTS);
  const second = checkDigit(numbers.slice(0, 13), SECOND_DIGIT_WEIGHTS);

  return numbers[12] === first && numbers[13] === second ? digits : null;
}

// Keeps only the valid CNPJs, as digits, each once, in order of first appearance.
export function extractValidCnpjs(values: string[]): string[] {
  const valid = values.flatMap((value) => normalizeCnpj(value) ?? []);
  return [...new Set(valid)];
}
