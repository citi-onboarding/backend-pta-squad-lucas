import { z } from "zod";

function optionalText() {
  return z
    .string()
    .optional()
    .transform((value) =>
      value === undefined || value.trim() === "" ? undefined : value,
    );
}

// A price in cents per million tokens. Empty means "not configured"; anything
// else must be a whole number, and the error never shows the value.
function optionalPrice() {
  return z.preprocess(
    (value) =>
      typeof value === "string" && value.trim() === "" ? undefined : value,
    z.coerce.number().int().min(0).max(1_000_000).optional(),
  );
}

const envSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  SERVER_HOST: z.string().min(1).default("0.0.0.0"),
  SERVER_PORT: z.coerce.number().int().positive().max(65_535).default(3001),
  LOG_LEVEL: z
    .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
    .default("info"),
  CORS_ORIGINS: z.string().default("http://localhost:5173"),
  DATABASE_URL: z.url().startsWith("postgresql://"),
  ERP_API_URL: z
    .url({ protocol: /^https$/ })
    .refine((url) => !url.endsWith("/"), {
      message: "ERP_API_URL must not end with a slash.",
    }),
  ERP_API_KEY: z.string().min(1),
  ERP_REQUEST_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .positive()
    .max(120_000)
    .default(60_000),
  // Only the exact strings are accepted: z.coerce.boolean() would read "false" as true.
  ERP_SYNC_ENABLED: z
    .enum(["true", "false"])
    .default("true")
    .transform((value) => value === "true"),
  // Stopgap admin credential until login exists (F01). Optional: without it every
  // administrator-only endpoint refuses all requests.
  ADMIN_API_TOKEN: z.string().min(32).optional(),
  // Document triage agent. Both are optional so the rest of the API starts without
  // them; an empty value (as copied from .env.example) means "not configured".
  ANTHROPIC_API_KEY: optionalText(),
  ANTHROPIC_MODEL: optionalText(),
  // Used only to estimate the cost of a triage run. Without both, runs are
  // recorded with no cost.
  ANTHROPIC_INPUT_CENTS_PER_MILLION_TOKENS: optionalPrice(),
  ANTHROPIC_OUTPUT_CENTS_PER_MILLION_TOKENS: optionalPrice(),
});

export type Environment = z.infer<typeof envSchema> & { corsOrigins: string[] };

export function parseEnvironment(input: NodeJS.ProcessEnv): Environment {
  const parsed = envSchema.parse(input);
  const corsOrigins = parsed.CORS_ORIGINS.split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  if (corsOrigins.length === 0) {
    throw new Error("CORS_ORIGINS must contain at least one origin.");
  }

  // The token key is always present (possibly undefined) so callers can read it.
  // Optional keys are always present (possibly undefined) so callers can read them.
  return {
    ...parsed,
    ADMIN_API_TOKEN: parsed.ADMIN_API_TOKEN,
    ANTHROPIC_API_KEY: parsed.ANTHROPIC_API_KEY,
    ANTHROPIC_MODEL: parsed.ANTHROPIC_MODEL,
    ANTHROPIC_INPUT_CENTS_PER_MILLION_TOKENS:
      parsed.ANTHROPIC_INPUT_CENTS_PER_MILLION_TOKENS,
    ANTHROPIC_OUTPUT_CENTS_PER_MILLION_TOKENS:
      parsed.ANTHROPIC_OUTPUT_CENTS_PER_MILLION_TOKENS,
    corsOrigins,
  };
}

export const env = parseEnvironment(process.env);
