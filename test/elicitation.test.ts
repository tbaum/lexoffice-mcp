import { CLIENT_CAPABILITIES_META_KEY, CLIENT_INFO_META_KEY, PROTOCOL_VERSION_META_KEY } from "@modelcontextprotocol/server";
import { StdioServerTransport, serveStdio } from "@modelcontextprotocol/server/stdio";
import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { createMcpServer } from "../src/app.js";
import { PendingStore } from "../src/pending.js";
import { ACME, fakeLexware } from "./harness.js";

type Answer = { action: "accept" | "decline" | "cancel"; content?: Record<string, unknown> };

async function commitOverStdio(capabilities: object, answer?: Answer) {
  const { client, requests } = fakeLexware({ "POST /v1/contacts": () => ({ id: "c-9" }) });
  const deps = { client, info: ACME, pending: new PendingStore(), cardKey: Buffer.alloc(32, 1), log: { write: () => {} } };
  const token = deps.pending.put({ mandant: "acme", operation: "create_contact", method: "POST", path: "/v1/contacts", body: {}, preview: "Kontakt X GmbH anlegen" });

  const input = new PassThrough();
  const output = new PassThrough();
  const lines: any[] = [];
  const asked: any[] = [];
  const send = (msg: object) => input.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n");
  let buffer = "";
  output.on("data", (chunk) => {
    buffer += chunk.toString();
    let i;
    while ((i = buffer.indexOf("\n")) >= 0) {
      const msg = JSON.parse(buffer.slice(0, i));
      buffer = buffer.slice(i + 1);
      lines.push(msg);
      if (msg.method === "elicitation/create") {
        asked.push(msg.params);
        send({ id: msg.id, result: answer });
      }
    }
  });
  const handle = serveStdio(() => createMcpServer(deps), { transport: new StdioServerTransport(input, output) });
  const reply = (id: number) => vi.waitFor(() => lines.find((l) => l.id === id && !l.method) ?? Promise.reject(new Error("no reply")));

  send({ id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities, clientInfo: { name: "t", version: "0" } } });
  await reply(1);
  send({ method: "notifications/initialized" });
  send({ id: 2, method: "tools/call", params: { name: "lexoffice_acme_commit", arguments: { token } } });
  const result = (await reply(2)).result;
  await handle.close();
  return { result, asked, writes: requests.filter((r) => r.method === "POST") };
}

describe("commit confirmation over MCP elicitation", () => {
  it("asks with the preview and writes after the user accepts", async () => {
    const { result, asked, writes } = await commitOverStdio({ elicitation: {} }, { action: "accept", content: { ausfuehren: true } });
    expect(asked[0].message).toBe("Kontakt X GmbH anlegen");
    expect(asked[0].requestedSchema.properties.ausfuehren.type).toBe("boolean");
    expect(result.isError).toBeFalsy();
    expect(writes).toHaveLength(1);
  });

  it.each<[string, Answer]>([
    ["declines", { action: "decline" }],
    ["cancels", { action: "cancel" }],
    ["accepts without ticking the box", { action: "accept", content: { ausfuehren: false } }],
  ])("writes nothing when the user %s", async (_, answer) => {
    const { result, writes } = await commitOverStdio({ elicitation: {} }, answer);
    expect(result.isError).toBe(true);
    expect(writes).toEqual([]);
  });

  it("refuses without asking when the client has no elicitation", async () => {
    const { result, asked, writes } = await commitOverStdio({});
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toContain("keine Rückfrage");
    expect(asked).toEqual([]);
    expect(writes).toEqual([]);
  });
});

async function commitModern(capabilities: object, answer?: Answer) {
  const { client, requests } = fakeLexware({ "POST /v1/contacts": () => ({ id: "c-9" }) });
  const deps = { client, info: ACME, pending: new PendingStore(), cardKey: Buffer.alloc(32, 1), log: { write: () => {} } };
  const token = deps.pending.put({ mandant: "acme", operation: "create_contact", method: "POST", path: "/v1/contacts", body: {}, preview: "Kontakt X GmbH anlegen" });

  const input = new PassThrough();
  const output = new PassThrough();
  const lines: any[] = [];
  let buffer = "";
  output.on("data", (chunk) => {
    buffer += chunk.toString();
    let i;
    while ((i = buffer.indexOf("\n")) >= 0) {
      lines.push(JSON.parse(buffer.slice(0, i)));
      buffer = buffer.slice(i + 1);
    }
  });
  const handle = serveStdio(() => createMcpServer(deps), { transport: new StdioServerTransport(input, output) });
  const reply = (id: number) => vi.waitFor(() => lines.find((l) => l.id === id && !l.method) ?? Promise.reject(new Error("no reply")));
  const _meta = {
    [PROTOCOL_VERSION_META_KEY]: "2026-07-28",
    [CLIENT_INFO_META_KEY]: { name: "t", version: "0" },
    [CLIENT_CAPABILITIES_META_KEY]: capabilities,
  };
  const call = (id: number, extra: object = {}) =>
    input.write(JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name: "lexoffice_acme_commit", arguments: { token }, _meta, ...extra } }) + "\n");

  call(1);
  const first = await reply(1);
  let final = first;
  if (answer && first.result?.resultType === "input_required") {
    call(2, { inputResponses: { confirm: answer } });
    final = await reply(2);
  }
  await handle.close();
  return { first, final, writes: requests.filter((r) => r.method === "POST") };
}

describe("commit confirmation over the 2026-07-28 input_required round trip", () => {
  it("asks with the preview before writing anything", async () => {
    const { first, writes } = await commitModern({ elicitation: {} });
    expect(first.result.resultType).toBe("input_required");
    expect(first.result.inputRequests.confirm.params.message).toBe("Kontakt X GmbH anlegen");
    expect(first.result.inputRequests.confirm.params.requestedSchema.properties.ausfuehren.type).toBe("boolean");
    expect(writes).toEqual([]);
  });

  it("writes once after the user accepts and ticks the box", async () => {
    const { final, writes } = await commitModern({ elicitation: {} }, { action: "accept", content: { ausfuehren: true } });
    expect(final.result.isError).toBeFalsy();
    expect(JSON.stringify(final.result.content)).toContain("c-9");
    expect(writes).toHaveLength(1);
  });

  it.each<[string, Answer]>([
    ["declines", { action: "decline" }],
    ["cancels", { action: "cancel" }],
    ["accepts without ticking the box", { action: "accept", content: { ausfuehren: false } }],
  ])("writes nothing when the user %s", async (_, answer) => {
    const { final, writes } = await commitModern({ elicitation: {} }, answer);
    expect(final.result.isError).toBe(true);
    expect(writes).toEqual([]);
  });

  it("refuses without asking when the client declares no elicitation", async () => {
    const { first, writes } = await commitModern({});
    expect(first.result.resultType).not.toBe("input_required");
    expect(first.result.isError).toBe(true);
    expect(JSON.stringify(first.result.content)).toContain("keine Rückfrage");
    expect(writes).toEqual([]);
  });
});
