// What is kept about one run of the agent. There is no field for the file,
// anything read from it, tool arguments, or the requester, on purpose.
export interface AgentRunEntry {
  startedAt: Date;
  // Null unless the run succeeded.
  documentType: "order" | "contract" | "other" | null;
  result:
    | "success"
    | "unreadable_pdf"
    | "timeout"
    | "invalid_answer"
    | "turns_exhausted"
    | "provider_error"
    | "internal_error";
  toolsCalled: string[];
  toolsRefused: string[];
  durationMs: number;
  inputTokens: number;
  outputTokens: number;
  // Millionths of a cent; null when a price is not configured.
  estimatedCostMicrocents: number | null;
}

export interface AgentRunRecorder {
  record(entry: AgentRunEntry): Promise<void>;
}
