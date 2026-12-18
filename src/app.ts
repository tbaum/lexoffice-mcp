import { McpServer } from "@modelcontextprotocol/server";
import { elicitConfirm, type Confirm } from "./confirm.js";
import { registerAll, type ToolContext } from "./tools/registry.js";

export const VERSION = "0.3.1";

export type ServerDeps = Omit<ToolContext, "confirm"> & { confirm?: Confirm };

export function createMcpServer(deps: ServerDeps): McpServer {
  const server = new McpServer({ name: `lexoffice-${deps.info.mandant}`, version: VERSION });
  registerAll(server, { ...deps, confirm: deps.confirm ?? elicitConfirm(server) });
  return server;
}
