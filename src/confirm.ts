import type { McpServer, ServerContext } from "@modelcontextprotocol/server";

export type Confirmation = "yes" | "no" | "unsupported";
export type Confirm = (message: string, req: ServerContext) => Promise<Confirmation>;

const CONFIRM_SCHEMA = {
  type: "object" as const,
  properties: { ausfuehren: { type: "boolean" as const, title: "Jetzt in lexoffice ausführen", default: false } },
  required: ["ausfuehren"],
};

/** Asks the user through the client (MCP elicitation); a client that cannot ask gets "unsupported". */
export function elicitConfirm(server: McpServer): Confirm {
  return async (message, req) => {
    if (!server.server.getClientCapabilities()?.elicitation) return "unsupported";
    try {
      const answer = await req.mcpReq.elicitInput({ mode: "form", message, requestedSchema: CONFIRM_SCHEMA });
      return answer.action === "accept" && answer.content?.ausfuehren === true ? "yes" : "no";
    } catch {
      return "unsupported";
    }
  };
}
