import {
  CLIENT_CAPABILITIES_META_KEY,
  inputRequired,
  inputResponse,
  type ClientCapabilities,
  type InputRequiredResult,
  type McpServer,
  type ServerContext,
} from "@modelcontextprotocol/server";
import { showsCards } from "./card.js";

export type Confirmation = "yes" | "no" | "unsupported" | { ask: InputRequiredResult };
export type Confirm = (message: string, req: ServerContext) => Promise<Confirmation>;

const CONFIRM_KEY = "confirm";

const CONFIRM_SCHEMA = {
  type: "object" as const,
  properties: { ausfuehren: { type: "boolean" as const, title: "Jetzt in lexoffice ausführen", default: false } },
  required: ["ausfuehren"],
};

function decide(action: string, content: Record<string, unknown> | undefined): Confirmation {
  return action === "accept" && content?.ausfuehren === true ? "yes" : "no";
}

function perRequestCapabilities(req: ServerContext): ClientCapabilities | undefined {
  const envelope = req.mcpReq.envelope as Record<string, unknown> | undefined;
  return envelope?.[CLIENT_CAPABILITIES_META_KEY] as ClientCapabilities | undefined;
}

export function needsCard(server: McpServer, req: ServerContext): boolean {
  const capabilities = perRequestCapabilities(req) ?? server.server.getClientCapabilities();
  return !capabilities?.elicitation && showsCards(capabilities);
}

/**
 * Asks the user through the client before a write. Protocol 2026-07-28 clients get an
 * input_required round trip; older clients get a server-to-client elicitation request.
 * A client that cannot ask gets "unsupported".
 */
export function elicitConfirm(server: McpServer): Confirm {
  return async (message, req) => {
    const answered = inputResponse(req.mcpReq.inputResponses, CONFIRM_KEY);
    if (answered.kind === "elicit") return decide(answered.action, answered.content);

    const modern = perRequestCapabilities(req);
    if (modern) {
      if (!modern.elicitation) return "unsupported";
      return { ask: inputRequired({ inputRequests: { [CONFIRM_KEY]: inputRequired.elicit({ mode: "form", message, requestedSchema: CONFIRM_SCHEMA }) } }) };
    }

    if (!server.server.getClientCapabilities()?.elicitation) return "unsupported";
    try {
      const answer = await req.mcpReq.elicitInput({ mode: "form", message, requestedSchema: CONFIRM_SCHEMA });
      return decide(answer.action, answer.content);
    } catch (e) {
      console.error(JSON.stringify({ level: "warn", msg: "elicitation failed", error: (e as Error).message }));
      return "unsupported";
    }
  };
}
