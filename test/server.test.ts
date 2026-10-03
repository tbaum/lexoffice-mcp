import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { AuthError } from "../src/auth.js";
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

let server: Server;
let base: string;
const audit: unknown[] = [];

beforeAll(async () => {
  const { client } = fakeLexware({ "GET /v1/profile": () => ({ companyName: "Acme GmbH" }) });
  const { ctx } = makeCtx(client, ACME);
  ctx.log = { write: (e) => audit.push(e) };
  const verifier = async (h: string | undefined) => {
    if (h === "Bearer good") return { sub: "thomas", scopes: ["lexoffice:acme"] };
    if (h === "Bearer noscope") throw new AuthError(403, "insufficient_scope");
    throw new AuthError(401, "invalid_token");
  };
  server = createServer(createApp(cfg, { ctx, verifier }));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

const mcp = (body: object, auth = "Bearer good", pv = "2025-06-18") =>
  fetch(`${base}/mcp`, {
    method: "POST",
    headers: { authorization: auth, "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": pv },
    body: JSON.stringify(body),
  });

const parse = async (res: Response) => {
  const t = await res.text();
  return JSON.parse(t.startsWith("{") ? t : t.split("\n").find((l) => l.startsWith("data: "))!.slice(6));
};

describe("http server", () => {
  it("answers readiness", async () => {
    const r = await fetch(`${base}/readyz`);
    expect(r.status).toBe(200);
  });

  it("serves protected resource metadata at both well-known paths", async () => {
    for (const p of ["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"]) {
      const r = await fetch(base + p);
      expect(r.status).toBe(200);
      expect((await r.json()).resource).toBe(cfg.resourceUrl);
    }
  });

  it("challenges a request without token", async () => {
    const r = await mcp({ jsonrpc: "2.0", id: 1, method: "tools/list" }, "");
    expect(r.status).toBe(401);
    expect(r.headers.get("www-authenticate")).toContain("resource_metadata=");
  });

  it("answers 403 for a token without the Mandant scope", async () => {
    const r = await mcp({ jsonrpc: "2.0", id: 1, method: "tools/list" }, "Bearer noscope");
    expect(r.status).toBe(403);
    expect(r.headers.get("www-authenticate")).toContain('error="insufficient_scope"');
  });

  for (const pv of ["2025-06-18", "2025-11-25"]) {
    it(`initializes with protocol ${pv} and lists tools`, async () => {
      const init = await parse(
        await mcp({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: pv, capabilities: {}, clientInfo: { name: "t", version: "1" } } }, "Bearer good", pv),
      );
      expect(init.result.protocolVersion).toBe(pv);
      const list = await parse(await mcp({ jsonrpc: "2.0", id: 2, method: "tools/list" }, "Bearer good", pv));
      expect(list.result.tools.length).toBeGreaterThan(20);
    });
  }

  it("records the token subject in the audit log", async () => {
    const { content } = (await parse(await mcp({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "lexoffice_acme_prepare_create_contact", arguments: { roles: { vendor: {} }, company: { name: "X" } } } }))).result;
    const token = content.map((c: { text: string }) => c.text).join("\n").match(/token: ([0-9a-f]{32})/)[1];
    await parse(await mcp({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "lexoffice_acme_commit", arguments: { token } } }));
    expect(audit.at(-1)).toMatchObject({ sub: "thomas" });
  });

  for (const method of ["GET", "DELETE"]) {
    it(`challenges an unauthenticated ${method} on /mcp`, async () => {
      const r = await fetch(`${base}/mcp`, { method });
      expect(r.status).toBe(401);
      expect(r.headers.get("www-authenticate")).toContain("resource_metadata=");
    });
  }

  it("answers 404 for other paths", async () => {
    expect((await fetch(`${base}/foo`)).status).toBe(404);
  });

  it("refuses bodies over 1 MB", async () => {
    const r = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: { authorization: "Bearer good", "content-type": "application/json" },
      body: "x".repeat(2 * 1024 * 1024),
    });
    expect(r.status).toBe(413);
  });
});
