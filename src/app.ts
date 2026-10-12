import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import type { IncomingMessage, RequestListener, ServerResponse } from "node:http";
import { pipeline, Readable } from "node:stream";
import { AuthError, challenge, protectedResourceMetadata } from "./auth.js";
import type { Config } from "./config.js";
import { registerAll, type ToolContext } from "./tools/registry.js";

const MAX_BODY = 1024 * 1024;

export interface AppDeps {
  /** Shared across requests: holds the client (rate limiter) and the pending-write store. */
  ctx: ToolContext;
  verifier: (authHeader: string | undefined) => Promise<{ sub: string; scopes: string[] }>;
}

class TooLarge extends Error {}

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY) throw new TooLarge();
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

function send(res: ServerResponse, status: number, body: string, headers: Record<string, string> = {}) {
  res.writeHead(status, { "content-type": "text/plain; charset=utf-8", ...headers }).end(body);
}

export function createApp(cfg: Config, deps: AppDeps): RequestListener {
  const handler = createMcpHandler(({ authInfo }) => {
    const server = new McpServer({ name: `lexoffice-${cfg.mandant}`, version: "0.1.2" });
    registerAll(server, { ...deps.ctx, sub: authInfo?.clientId });
    return server;
  });
  const metadata = JSON.stringify(protectedResourceMetadata(cfg));
  const mcpPath = new URL(cfg.resourceUrl).pathname;

  return async (req, res) => {
    try {
      const path = (req.url ?? "/").split("?")[0];
      if (req.method === "GET" && path === "/readyz") return send(res, 200, "ok");
      if (req.method === "GET" && (path === "/.well-known/oauth-protected-resource" || path === `/.well-known/oauth-protected-resource${mcpPath}`))
        return send(res, 200, metadata, { "content-type": "application/json" });
      if (path !== mcpPath) return send(res, 404, "not found");

      let auth;
      try {
        auth = await deps.verifier(req.headers.authorization);
      } catch (e) {
        if (!(e instanceof AuthError)) throw e;
        return send(res, e.status, e.code, { "www-authenticate": challenge(cfg, e) });
      }

      const body = req.method === "POST" ? await readBody(req) : undefined;
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
      // The library releases a request's server, transport and keep-alive timer only when the body is
      // read to the end, cancelled, or this signal aborts. A subscriptions/listen stream never ends by
      // itself, so a client that goes away has to be reported both ways: the signal covers the time
      // before the response exists, pipeline() cancels the body afterwards (pipe() would only stop reading).
      const gone = new AbortController();
      res.on("close", () => {
        if (!res.writableFinished) gone.abort();
      });
      const request = new Request(`${new URL(cfg.resourceUrl).origin}${req.url}`, { method: req.method, headers, body: body ? new Uint8Array(body) : undefined, signal: gone.signal });
      // authInfo.clientId carries the token SUBJECT (user), not the OAuth client id: the
      // factory reads it back as ctx.sub for the audit log.
      const response = await handler.fetch(request, {
        authInfo: { token: "(verified)", clientId: auth.sub, scopes: auth.scopes },
      });
      if (res.destroyed) return void response.body?.cancel().catch(() => {});
      res.writeHead(response.status, Object.fromEntries(response.headers));
      if (response.body) pipeline(Readable.fromWeb(response.body as any), res, () => {});
      else res.end();
    } catch (e) {
      if (e instanceof TooLarge) return send(res, 413, "payload too large");
      console.error(JSON.stringify({ level: "error", msg: "request failed", error: (e as Error).name }));
      if (!res.headersSent) send(res, 500, "internal error");
      else res.end();
    }
  };
}
