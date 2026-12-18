import { McpServer } from "@modelcontextprotocol/server";
import { registerAll, type ToolContext } from "./tools/registry.js";

export const VERSION = "0.2.0";

export function createMcpServer(ctx: ToolContext): McpServer {
  const server = new McpServer({ name: `lexoffice-${ctx.info.mandant}`, version: VERSION });
  registerAll(server, ctx);
  return server;
}
