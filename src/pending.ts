import { randomBytes as nodeRandomBytes } from "node:crypto";
import type { Mandant } from "./config.js";

/** A write prepared by a prepare_* tool, executed verbatim by commit. */
export interface PendingOp {
  mandant: Mandant;
  operation: string;
  method: "POST" | "PUT";
  path: string;
  body: unknown;
  preview: string;
}

export type PendingFailure = "unknown" | "expired" | "used" | "wrong-mandant";

export class PendingError extends Error {
  constructor(readonly reason: PendingFailure) {
    super(
      {
        unknown: "Unbekanntes Token – Vorgang neu vorbereiten.",
        expired: "Token abgelaufen – Vorgang neu vorbereiten.",
        used: "Token wurde bereits verwendet – nichts ausgeführt.",
        "wrong-mandant": "Token gehört zu einem anderen Mandanten – nichts ausgeführt.",
      }[reason],
    );
    this.name = "PendingError";
  }
}

interface Entry {
  op: PendingOp;
  expiresAt: number;
  used: boolean;
}

/**
 * In-memory, single-use tokens for prepared writes. The payload is frozen at prepare time
 * (deep copy), so nothing the model sends later can change what commit executes.
 * Process-local on purpose: a restart drops all pending writes.
 */
export class PendingStore {
  private readonly entries = new Map<string, Entry>();
  private readonly ttlMs: number;
  private readonly now: () => number;
  private readonly randomBytes: (n: number) => Buffer;

  constructor(opts: { ttlMs?: number; now?: () => number; randomBytes?: (n: number) => Buffer } = {}) {
    this.ttlMs = opts.ttlMs ?? 600_000;
    this.now = opts.now ?? Date.now;
    this.randomBytes = opts.randomBytes ?? nodeRandomBytes;
  }

  get size(): number {
    return this.entries.size;
  }

  put(op: PendingOp): string {
    this.sweep();
    const token = this.randomBytes(16).toString("hex");
    this.entries.set(token, { op: structuredClone(op), expiresAt: this.now() + this.ttlMs, used: false });
    return token;
  }

  /** Validates a token without using it up. */
  peek(token: string, mandant: Mandant): PendingOp {
    return structuredClone(this.valid(token, mandant).op);
  }

  take(token: string, mandant: Mandant): PendingOp {
    const entry = this.valid(token, mandant);
    entry.used = true;
    return structuredClone(entry.op);
  }

  private valid(token: string, mandant: Mandant): Entry {
    const entry = this.entries.get(token);
    this.sweep();
    if (!entry) throw new PendingError("unknown");
    if (entry.used) throw new PendingError("used");
    if (this.now() > entry.expiresAt) throw new PendingError("expired");
    if (entry.op.mandant !== mandant) throw new PendingError("wrong-mandant");
    return entry;
  }

  private sweep(): void {
    const t = this.now();
    for (const [token, e] of this.entries) if (t > e.expiresAt) this.entries.delete(token);
  }
}
