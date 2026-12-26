export const CARD_HTML = `<!doctype html>
<html lang="de">
<meta charset="utf-8">
<title>Änderung bestätigen</title>
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; padding: 14px; font: 14px/1.45 system-ui, sans-serif; color: light-dark(#1f1f1e, #f0eee6); background: transparent; }
  #preview { white-space: pre-wrap; overflow-wrap: anywhere; max-height: 420px; overflow: auto; }
  #details { margin-top: 10px; }
  summary { cursor: pointer; }
  pre { margin: 6px 0 0; font: 12px/1.4 ui-monospace, monospace; white-space: pre-wrap; overflow-wrap: anywhere; max-height: 320px; overflow: auto; }
  #status { margin-top: 10px; white-space: pre-wrap; overflow-wrap: anywhere; font-weight: 600; }
  #actions { margin-top: 12px; display: flex; gap: 8px; }
  button { font: inherit; padding: 6px 14px; border-radius: 8px; border: 1px solid light-dark(#b8b5a9, #5c5a52); background: transparent; color: inherit; cursor: pointer; }
  #run { background: light-dark(#1f1f1e, #f0eee6); color: light-dark(#fff, #1f1f1e); border-color: transparent; }
  button:disabled { opacity: .5; cursor: default; }
  [hidden] { display: none !important; }
</style>
<div id="preview"></div>
<details id="details" hidden><summary>Vollständiger Request</summary><pre id="request"></pre></details>
<div id="status" role="status">Lade Vorschau …</div>
<div id="actions" hidden><button id="run">Ausführen</button><button id="cancel">Abbrechen</button></div>
<script>
  const el = (id) => document.getElementById(id);
  const waiting = new Map();
  let nextId = 1;
  let change;

  const post = (message) => window.parent.postMessage({ jsonrpc: "2.0", ...message }, "*");
  const request = (method, params) => new Promise((resolve, reject) => {
    waiting.set(nextId, { resolve, reject });
    post({ id: nextId++, method, params });
  });
  const textOf = (result) => (result.content ?? []).filter((c) => c.type === "text").map((c) => c.text).join("\\n");
  const setTheme = (context) => {
    if (context?.theme) document.documentElement.style.colorScheme = context.theme;
  };

  function show(result) {
    change = result._meta?.["lexoffice-mcp/change"];
    el("preview").textContent = change ? change.preview : textOf(result);
    el("request").textContent = change?.request ?? "";
    el("details").hidden = !change;
    el("status").textContent = change ? "Noch nichts geschrieben." : "";
    el("actions").hidden = !change;
  }

  async function decide(execute) {
    el("run").disabled = el("cancel").disabled = true;
    el("status").textContent = execute ? "Wird ausgeführt …" : "Wird abgebrochen …";
    let outcome;
    try {
      const result = await request("tools/call", { name: change.tool, arguments: { token: change.token, execute } });
      outcome = result.isError ? "Fehler: " + result.content.at(-1).text : result.content[1].text;
      const context = outcome + (execute && !result.isError ? "\\n" + textOf(result) : "");
      request("ui/update-model-context", { content: [{ type: "text", text: context }] }).catch(() => {});
    } catch (e) {
      outcome = "Status unklar, bitte in lexoffice nachsehen: " + (e.message ?? "keine Antwort");
    }
    el("status").textContent = outcome;
    el("actions").hidden = true;
  }

  window.addEventListener("message", ({ source, data }) => {
    if (source !== window.parent || data?.jsonrpc !== "2.0") return;
    if (data.method === "ui/notifications/tool-result") return show(data.params);
    if (data.method === "ui/notifications/host-context-changed") return setTheme(data.params);
    if (data.method === "ping" || data.method === "ui/resource-teardown") return post({ id: data.id, result: {} });
    const caller = waiting.get(data.id);
    if (!caller || data.method) return;
    waiting.delete(data.id);
    if (data.error) caller.reject(data.error);
    else caller.resolve(data.result);
  });
  el("run").addEventListener("click", () => decide(true));
  el("cancel").addEventListener("click", () => decide(false));

  request("ui/initialize", { protocolVersion: "2026-01-26", appInfo: { name: "lexoffice-mcp", version: "1" }, appCapabilities: {} }).then((host) => {
    setTheme(host.hostContext);
    post({ method: "ui/notifications/initialized" });
    new ResizeObserver(() => post({ method: "ui/notifications/size-changed", params: { height: Math.ceil(document.documentElement.getBoundingClientRect().height) } })).observe(document.documentElement);
  });
</script>
</html>
`;
