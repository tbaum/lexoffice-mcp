import { createHmac, hkdfSync, randomUUID, timingSafeEqual } from "node:crypto";
import type { ClientCapabilities, McpServer } from "@modelcontextprotocol/server";
import { CARD_HTML } from "./card-html.js";
import { PendingError, type PendingOp } from "./pending.js";

const EXTENSION = "io.modelcontextprotocol/ui";
const MIME_TYPE = "text/html;profile=mcp-app";
const CARD_URI = "ui://lexoffice-mcp/confirm.html";
const VALID_MS = 10 * 60_000;

export const CARD_META = { ui: { resourceUri: CARD_URI } };
export const CARD_ONLY_META = { ui: { visibility: ["app"] } };

export function showsCards(capabilities: ClientCapabilities | undefined): boolean {
  const ui = capabilities?.extensions?.[EXTENSION] as { mimeTypes?: unknown } | undefined;
  return Array.isArray(ui?.mimeTypes) && ui.mimeTypes.includes(MIME_TYPE);
}

export function registerCard(server: McpServer): void {
  server.registerResource("confirm", CARD_URI, { mimeType: MIME_TYPE }, async () => ({
    contents: [{ uri: CARD_URI, mimeType: MIME_TYPE, text: CARD_HTML, _meta: { ui: { prefersBorder: true } } }],
  }));
}

type Sealed = { op: PendingOp; id: string; until: number };

const spent = new Map<string, number>();
export const cardKey = (apiKey: string, mandant: string) => Buffer.from(hkdfSync("sha256", apiKey, mandant, "lexoffice-mcp confirmation card", 32));
const sign = (key: Buffer, body: string) => createHmac("sha256", key).update(body).digest();

export function sealOp(key: Buffer, op: PendingOp): string {
  const sealed: Sealed = { op, id: randomUUID(), until: Date.now() + VALID_MS };
  const body = Buffer.from(JSON.stringify(sealed)).toString("base64url");
  return `${body}.${sign(key, body).toString("base64url")}`;
}

export function redeemOp(key: Buffer, token: string): PendingOp {
  const [body = "", signature = ""] = token.split(".");
  const given = Buffer.from(signature, "base64url");
  const expected = sign(key, body);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw new PendingError("unknown");
  const { op, id, until } = JSON.parse(Buffer.from(body, "base64url").toString()) as Sealed;
  const now = Date.now();
  for (const [old, end] of spent) if (end < now) spent.delete(old);
  if (until < now) throw new PendingError("expired");
  if (spent.has(id)) throw new PendingError("used");
  spent.set(id, until);
  return op;
}
