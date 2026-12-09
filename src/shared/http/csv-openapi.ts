import { z } from "./openapi-zod.js";

// The 200 answer of a CSV export in the OpenAPI contract.
export function csvFileResponse(description: string) {
  return {
    description,
    headers: {
      "Content-Disposition": {
        description:
          'attachment; filename="<name>-AAAA-MM-DD.csv", with "-incompleto" before the extension when the row limit cut the file',
        schema: { type: "string" as const },
      },
    },
    content: { "text/csv": { schema: z.string() } },
  };
}
