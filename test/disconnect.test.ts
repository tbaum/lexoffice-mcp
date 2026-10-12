import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { ACME, fakeLexware, makeCtx } from "./harness.js";

const cfg = loadConfig({
  MANDANT: "acme",
  EXPECTED_COMPANY_NAME: "Acme GmbH",
  LEXOFFICE_API_KEY: "k",
  RESOURCE_URL: "https://lexoffice-a.example.com/mcp",
  OAUTH_ISSUER: "https://auth.example.com",
  OAUTH_JWKS_URL: "https://auth.example.com/jwks",
  OAUTH_REQUIRED_SCOPE: "lexoffice:acme",
});
const MODERN = "2026-07-28";

let server: Server;
let base: string;

beforeAll(async () => {
  const { ctx } = makeCtx(fakeLexware({}).client, ACME);
  ctx.log = { write: () => {} };
  const verifier = async () => ({ sub: "thomas", scopes: ["lexoffice:acme"] });
  server = createServer(createApp(cfg, { ctx, verifier }));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

describe("client disconnect", () => {
  // subscriptions/listen is a long-lived SSE stream with a 15 s keep-alive. The library ends it only
  // when the body is cancelled or the request signal aborts; nothing else ever finishes it. Clients
  // reconnect all day, so every abandoned stream must be released — otherwise they pile up until the
  // library's 1024-subscription cap refuses new ones and the process grows until it is killed
  // (2026-10-12: both pods OOMKilled at 256 Mi roughly every 35 h, without a single tool call logged).
  it("abandoned subscriptions/listen streams are released", async () => {
    const listen = async (id: number) => {
      const client = new AbortController();
      const res = await fetch(`${base}/mcp`, {
        method: "POST",
        signal: client.signal,
        headers: { authorization: "Bearer good", "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": MODERN, "mcp-method": "subscriptions/listen" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id,
          method: "subscriptions/listen",
          params: {
            notifications: { toolsListChanged: true },
            _meta: { "io.modelcontextprotocol/protocolVersion": MODERN, "io.modelcontextprotocol/clientCapabilities": {} },
          },
        }),
      });
      const first = res.body ? new TextDecoder().decode((await res.body.getReader().read()).value) : "";
      client.abort();
      return first;
    };

    expect(await listen(1)).toContain("notifications/subscriptions/acknowledged");
    for (let id = 2; id <= 1030; id++) await listen(id);
    expect(await listen(1031)).toContain("notifications/subscriptions/acknowledged");
  }, 60_000);
});
