import type { CallToolResult, McpServer } from "@modelcontextprotocol/server";
import * as z from "zod";
import type { AuditLog } from "../audit.js";
import type { Confirm } from "../confirm.js";
import type { Mandant } from "../config.js";
import type { LexwareClient } from "../lexware/client.js";
import type { MandantInfo } from "../mandant.js";
import type { PendingStore } from "../pending.js";
import { registerRead } from "./read.js";
import { registerWrite } from "./write.js";

export interface ToolContext {
  client: LexwareClient;
  info: MandantInfo;
  pending: PendingStore;
  cardKey: Buffer;
  log: AuditLog;
  /** Asks the user before a commit executes. */
  confirm: Confirm;
}

export const MANDANT_RULE =
  "Mandant nie annehmen – hat der Nutzer die Firma in diesem Chat nicht ausdrücklich genannt, erst nachfragen. " +
  "Kein Wechsel zum anderen Mandanten in derselben Sitzung.";

export const RO = { readOnlyHint: true, destructiveHint: false, openWorldHint: true } as const;
export const DESTRUCTIVE = { readOnlyHint: false, destructiveHint: true, openWorldHint: true } as const;

/** Lexware ids are UUIDs; accept only id-shaped strings so nothing can retarget the path. */
export const idParam = z.string().regex(/^[A-Za-z0-9-]{1,64}$/, "not a Lexware id");

export function toolName(m: Mandant, name: string): string {
  return `lexoffice_${m}_${name}`;
}

export function describe(info: MandantInfo, text: string): string {
  return `Mandant: ${info.companyName} (${info.mandant}). ${text}\n\n${MANDANT_RULE}`;
}

/** Every result starts with the Mandant header, then an optional summary, then the data as JSON. */
export function reply(info: MandantInfo, data: unknown, summary?: string): CallToolResult {
  const content: CallToolResult["content"] = [{ type: "text", text: info.header }];
  if (summary) content.push({ type: "text", text: summary });
  if (data !== undefined) content.push({ type: "text", text: JSON.stringify(data) });
  return { content };
}

export function registerAll(server: McpServer, ctx: ToolContext): void {
  registerRead(server, ctx);
  registerWrite(server, ctx);
}
