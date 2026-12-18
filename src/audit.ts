import type { Mandant } from "./config.js";

export interface AuditEntry {
  mandant: Mandant;
  operation: string;
  status: number;
  resultId?: string;
  outcome: "ok" | "error" | "unknown";
}

export interface AuditLog {
  write(e: AuditEntry): void;
}

/** One JSON line per write on stderr (stdout carries the MCP protocol). Never payloads, keys or tokens. */
export const stderrAudit: AuditLog = {
  write(e) {
    process.stderr.write(JSON.stringify({ ts: new Date().toISOString(), audit: "lexoffice-write", ...e }) + "\n");
  },
};
