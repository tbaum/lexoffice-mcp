import type { Mandant } from "./config.js";

export interface AuditEntry {
  mandant: Mandant;
  operation: string;
  status: number;
  resultId?: string;
  sub?: string;
  outcome: "ok" | "error" | "unknown";
}

export interface AuditLog {
  write(e: AuditEntry): void;
}

/** One JSON line per write on stdout (→ Loki). Never payloads, keys or tokens. */
export const stdoutAudit: AuditLog = {
  write(e) {
    process.stdout.write(JSON.stringify({ ts: new Date().toISOString(), audit: "lexoffice-write", ...e }) + "\n");
  },
};
