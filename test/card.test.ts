import { StdioServerTransport, serveStdio } from "@modelcontextprotocol/server/stdio";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMcpServer } from "../src/app.js";
import { cardKey, redeemOp, sealOp } from "../src/card.js";
import { PendingStore, type PendingOp } from "../src/pending.js";
import { ACME, fakeLexware } from "./harness.js";

const CARDS = { extensions: { "io.modelcontextprotocol/ui": { mimeTypes: ["text/html;profile=mcp-app"] } } };
const KEY = cardKey("test-api-key", "acme");
const contact = (name: string) => ({ roles: { customer: {} }, company: { name } });

type Change = { tool: string; token: string; preview: string; request: string };

async function connect(key = KEY, capabilities: object = CARDS) {
  const { client, requests } = fakeLexware({ "POST /v1/contacts": () => ({ id: "c-9" }) });
  const deps = { client, info: ACME, pending: new PendingStore(), cardKey: key, log: { write: () => {} } };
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
  const send = (msg: object) => input.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n");
  let id = 0;
  const call = async (method: string, params: object = {}) => {
    const mine = ++id;
    send({ id: mine, method, params });
    return (await vi.waitFor(() => lines.find((l) => l.id === mine && !l.method) ?? Promise.reject(new Error("no reply")))).result;
  };
  await call("initialize", { protocolVersion: "2025-11-25", capabilities, clientInfo: { name: "t", version: "0" } });
  send({ method: "notifications/initialized" });
  const prepare = async (name: string) => {
    const result = await call("tools/call", { name: "lexoffice_acme_prepare_create_contact", arguments: contact(name) });
    return { result, change: result._meta?.["lexoffice-mcp/change"] as Change };
  };
  const click = (change: Change, execute: boolean) => call("tools/call", { name: change.tool, arguments: { token: change.token, execute } });
  return { call, prepare, click, writes: () => requests.filter((r) => r.method !== "GET"), close: () => handle.close() };
}

describe("confirmation card", () => {
  it("offers the card for every prepare tool and hides the confirming tool from the model", async () => {
    const c = await connect();
    const { tools } = await c.call("tools/list");
    const ui = (t: any) => t._meta?.ui;
    const prepares = tools.filter((t: any) => t.name.includes("_prepare_"));
    expect(prepares).toHaveLength(7);
    for (const t of prepares) expect(ui(t).resourceUri).toBe("ui://lexoffice-mcp/confirm.html");
    expect(ui(tools.find((t: any) => t.name.endsWith("confirm_card")))).toEqual({ visibility: ["app"] });
    expect((await c.call("resources/read", { uri: ui(prepares[0]).resourceUri })).contents[0].mimeType).toBe("text/html;profile=mcp-app");
    await c.close();
  });

  it("shows summary and full request, keeps the token from the model, and writes exactly that request on click", async () => {
    const c = await connect();
    const { result, change } = await c.prepare("Muster GmbH");
    expect(change.preview).toContain("Mandant: Acme GmbH (acme)\nKontakt anlegen");
    expect(JSON.stringify(result.content)).toContain("erst durch seinen Klick");
    expect(JSON.stringify(result.content)).not.toContain(change.token);
    expect(JSON.stringify(result.content)).not.toMatch(/token: /);
    expect(c.writes()).toEqual([]);
    expect(JSON.stringify((await c.click(change, true)).content)).toContain("c-9");
    expect(c.writes().map((r) => r.body)).toEqual([JSON.parse(change.request)]);
    await c.close();
  });

  it("writes once per card and never after a cancel", async () => {
    const c = await connect();
    const first = (await c.prepare("A")).change;
    await c.click(first, true);
    expect((await c.click(first, true)).isError).toBe(true);
    const second = (await c.prepare("B")).change;
    expect(JSON.stringify((await c.click(second, false)).content)).toContain("abgebrochen");
    expect((await c.click(second, true)).isError).toBe(true);
    expect(c.writes()).toHaveLength(1);
    await c.close();
  });

  it("accepts the click in a second process of the same company, but not of another one", async () => {
    const [asking, clicking, other] = [await connect(), await connect(), await connect(cardKey("test-api-key", "other"))];
    const { change } = await asking.prepare("A");
    expect((await other.click(change, true)).isError).toBe(true);
    expect((await clicking.click(change, true)).isError).toBeFalsy();
    expect(other.writes()).toEqual([]);
    expect(clicking.writes()).toHaveLength(1);
    for (const c of [asking, clicking, other]) await c.close();
  });

  it.each([["both", { ...CARDS, elicitation: {} }], ["neither", {}]])("keeps preview, token and commit for clients that support %s", async (_n, capabilities) => {
    const c = await connect(KEY, capabilities);
    const { result, change } = await c.prepare("A");
    expect(change).toBeUndefined();
    expect(JSON.stringify(result.content)).toMatch(/token: [0-9a-f]{32}/);
    await c.close();
  });
});

describe("sealed operation", () => {
  const op: PendingOp = { mandant: "acme", operation: "create_contact", method: "POST", path: "/v1/contacts", body: { note: "Ada" }, preview: "Ada" };
  afterEach(() => vi.useRealTimers());

  it("expires after ten minutes", () => {
    vi.useFakeTimers();
    const token = sealOp(KEY, op);
    vi.advanceTimersByTime(10 * 60_000 + 1);
    expect(() => redeemOp(KEY, token)).toThrow("abgelaufen");
  });

  it("rejects altered content and garbage", () => {
    const [body, signature] = sealOp(KEY, op).split(".");
    const altered = Buffer.from(Buffer.from(body!, "base64url").toString().replaceAll("Ada", "Eva")).toString("base64url");
    for (const token of [`${altered}.${signature}`, body!, "", ".", "x.y.z"]) expect(() => redeemOp(KEY, token)).toThrow("Unbekanntes Token");
    expect(redeemOp(KEY, `${body}.${signature}`)).toEqual(op);
  });
});
