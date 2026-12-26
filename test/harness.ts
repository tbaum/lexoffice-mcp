import { createMcpHandler } from "@modelcontextprotocol/server";
import { createMcpServer } from "../src/app.js";
import type { Confirm, Confirmation } from "../src/confirm.js";
import type { AuditEntry } from "../src/audit.js";
import { LexwareClient } from "../src/lexware/client.js";
import type { MandantInfo } from "../src/mandant.js";
import { PendingStore } from "../src/pending.js";
import type { ToolContext } from "../src/tools/registry.js";

export interface Recorded {
  method: string;
  path: string;
  query: URLSearchParams;
  body: unknown;
}

type Route = (req: Recorded) => Response | object;

export const ACME: MandantInfo = {
  mandant: "acme",
  companyName: "Acme GmbH",
  organizationId: "org-acme",
  header: "Mandant: Acme GmbH (acme)",
};

/** Fake Lexware API: routes keyed "METHOD /path"; records every request. */
export function fakeLexware(routes: Record<string, Route>) {
  const requests: Recorded[] = [];
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const rec: Recorded = {
      method: init?.method ?? "GET",
      path: url.pathname,
      query: url.searchParams,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    };
    requests.push(rec);
    const route = routes[`${rec.method} ${rec.path}`];
    if (!route) return new Response(JSON.stringify({ message: "not found" }), { status: 404 });
    const out = route(rec);
    if (out instanceof Response) return out;
    return new Response(JSON.stringify(out), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  const client = new LexwareClient({
    baseUrl: "https://api.lexware.io",
    apiKey: "test-api-key",
    fetchFn,
    sleep: async () => {},
    rateLimit: { capacity: 1000, refillPerSec: 1000 },
  });
  return { client, requests };
}

export function makeCtx(client: LexwareClient, info: MandantInfo = ACME, answer: Confirmation = "yes") {
  const audit: AuditEntry[] = [];
  const asked: string[] = [];
  const confirm: Confirm = async (message) => (asked.push(message), answer);
  const ctx: ToolContext = { client, info, pending: new PendingStore(), cardKey: Buffer.alloc(32, 1), log: { write: (e) => audit.push(e) }, confirm };
  return { ctx, audit, asked };
}

export function handlerFor(ctx: ToolContext) {
  return createMcpHandler(() => createMcpServer(ctx));
}

let nextId = 1;
/** One JSON-RPC exchange over the legacy (2025-06-18) stateless HTTP path, as claude.ai uses it today. */
export async function rpc(ctx: ToolContext, method: string, params: object = {}) {
  const res = await handlerFor(ctx).fetch(
    new Request("http://localhost/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2025-06-18",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: nextId++, method, params }),
    }),
  );
  const text = await res.text();
  const data = text.startsWith("{") ? text : text.split("\n").find((l) => l.startsWith("data: "))!.slice(6);
  return JSON.parse(data) as { result?: any; error?: { message: string } };
}

export async function listTools(ctx: ToolContext) {
  return (await rpc(ctx, "tools/list")).result.tools as Array<{
    name: string;
    description: string;
    annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean };
  }>;
}

export async function callTool(ctx: ToolContext, name: string, args: object) {
  const r = await rpc(ctx, "tools/call", { name, arguments: args });
  if (r.error) return { isError: true, content: [{ type: "text", text: r.error.message }] } as any;
  return r.result as { isError?: boolean; content: Array<{ type: string; text?: string; resource?: any }> };
}

export const texts = (r: { content: Array<{ type: string; text?: string }> }) =>
  r.content.filter((c) => c.type === "text").map((c) => c.text!);
