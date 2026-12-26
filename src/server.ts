import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { createMcpServer } from "./app.js";
import { stderrAudit } from "./audit.js";
import { cardKey } from "./card.js";
import { loadConfig } from "./config.js";
import { LexwareClient } from "./lexware/client.js";
import { verifyMandant } from "./mandant.js";
import { PendingStore } from "./pending.js";

const LEXWARE_BASE_URL = "https://api.lexware.io";

async function main() {
  const cfg = loadConfig(process.env);
  const client = new LexwareClient({ baseUrl: LEXWARE_BASE_URL, apiKey: cfg.apiKey, debug: cfg.debug });
  const info = await verifyMandant(client, cfg);
  const ctx = { client, info, pending: new PendingStore(), cardKey: cardKey(cfg.apiKey, info.mandant), log: stderrAudit };
  serveStdio(() => createMcpServer(ctx), { onerror: (e) => log("error", "transport error", e.name) });
  log("info", `serving ${info.header} on stdio`);
}

function log(level: string, msg: string, error?: string) {
  console.error(JSON.stringify({ level, msg, ...(error && { error }) }));
}

main().catch((e: Error) => {
  log("fatal", e.message, e.name);
  process.exit(1);
});
