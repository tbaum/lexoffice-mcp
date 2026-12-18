import { StdioServerTransport, serveStdio } from "@modelcontextprotocol/server/stdio";
import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { createMcpServer, VERSION } from "../src/app.js";
import { stderrAudit } from "../src/audit.js";
import { fakeLexware, makeCtx } from "./harness.js";

function connect() {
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
  const { ctx } = makeCtx(fakeLexware({}).client);
  const handle = serveStdio(() => createMcpServer(ctx), { transport: new StdioServerTransport(input, output) });
  const send = (msg: object) => input.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n");
  const reply = (id: number) => vi.waitFor(() => lines.find((l) => l.id === id) ?? Promise.reject(new Error("no reply")));
  return { send, reply, lines, handle };
}

describe("stdio server", () => {
  it("initializes and lists the Mandant tools, writing only JSON-RPC to stdout", async () => {
    const { send, reply, lines, handle } = connect();
    send({ id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "0" } } });
    expect((await reply(1)).result.serverInfo).toMatchObject({ name: "lexoffice-acme", version: VERSION });
    send({ method: "notifications/initialized" });
    send({ id: 2, method: "tools/list" });
    const names = (await reply(2)).result.tools.map((t: { name: string }) => t.name);
    expect(names).toContain("lexoffice_acme_get_profile");
    expect(names).toContain("lexoffice_acme_commit");
    expect(lines.every((l) => l.jsonrpc === "2.0")).toBe(true);
    await handle.close();
  });
});

describe("audit log", () => {
  it("goes to stderr, never to the protocol channel on stdout", () => {
    const err = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const out = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    stderrAudit.write({ mandant: "acme", operation: "create_contact", status: 200, resultId: "c-1", outcome: "ok" });
    expect(out).not.toHaveBeenCalled();
    expect(JSON.parse(String(err.mock.calls[0]![0]))).toMatchObject({ audit: "lexoffice-write", mandant: "acme", outcome: "ok" });
    err.mockRestore();
    out.mockRestore();
  });
});
