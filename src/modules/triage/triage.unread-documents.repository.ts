import type { Database } from "../../shared/database/create-database.js";

// What is kept about a refused file. There is no field for the file, its name,
// or anything read from it, on purpose.
export interface UnreadDocumentEntry {
  reason: "not_a_pdf" | "unreadable_pdf";
  mimeType: string;
  sizeBytes: number;
  requestedById: string;
}

export interface UnreadDocumentRecorder {
  record(entry: UnreadDocumentEntry): Promise<void>;
}

export function createUnreadDocumentRepository(
  database: Database,
): UnreadDocumentRecorder {
  return {
    async record(entry) {
      await database.unreadDocument.create({
        data: {
          reason: entry.reason,
          mimeType: entry.mimeType,
          sizeBytes: entry.sizeBytes,
          requestedById: entry.requestedById,
        },
      });
    },
  };
}
