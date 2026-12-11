import { XLSX_CONTENT_TYPE } from "../spreadsheet/spreadsheet.js";
import { z } from "./openapi-zod.js";

// The 200 answer of a list export in the OpenAPI contract: a binary .xlsx.
export function spreadsheetFileResponse(description: string) {
  return {
    description,
    headers: {
      "Content-Disposition": {
        description:
          'attachment; filename="<name>-AAAA-MM-DD.xlsx", with "-incompleto" before the extension when the row limit cut the file',
        schema: { type: "string" as const },
      },
    },
    content: {
      [XLSX_CONTENT_TYPE]: {
        schema: z.string().openapi({ format: "binary" }),
      },
    },
  };
}
