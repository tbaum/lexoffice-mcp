import { createServer } from "node:http";
import { createApp } from "./app.js";
import { stdoutAudit } from "./audit.js";
import { createVerifier } from "./auth.js";
import { loadConfig } from "./config.js";
import { LexwareClient } from "./lexware/client.js";
import { verifyMandant } from "./mandant.js";
import { PendingStore } from "./pending.js";

const LEXWARE_BASE_URL = "https://api.lexware.io";

async function main() {
  const cfg = loadConfig(process.env);
  const client = new LexwareClient({ baseUrl: LEXWARE_BASE_URL, apiKey: cfg.apiKey, debug: cfg.debug });
  // Refuse to serve unless the key belongs to the expected company (guards against swapped secrets).
  const info = await verifyMandant(client, cfg);
  const app = createApp(cfg, {
    ctx: { client, info, pending: new PendingStore(), log: stdoutAudit },
    verifier: createVerifier(cfg),
  });
  createServer(app).listen(cfg.port, () => {
    console.log(JSON.stringify({ level: "info", msg: "listening", port: cfg.port, mandant: info.mandant, company: info.companyName }));
  });
}

main().catch((e: Error) => {
  console.error(JSON.stringify({ level: "fatal", msg: e.message, error: e.name }));
  process.exit(1);
});
