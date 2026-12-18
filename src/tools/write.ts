import type { CallToolResult, McpServer, ServerContext } from "@modelcontextprotocol/server";
import * as z from "zod";
import { LexwareApiError } from "../lexware/errors.js";
import { PendingError, type PendingOp } from "../pending.js";
import { deepMergePatch, mergeAddresses } from "./merge.js";
import { DOCUMENT_PATHS } from "./read.js";
import { DESTRUCTIVE, describe, idParam, reply, RO, toolName, type ToolContext } from "./registry.js";
import {
  articleInputShape,
  articleUpdateShape,
  contactInputShape,
  contactUpdateShape,
  genericDocumentInputShape,
  invoiceInputShape,
  quotationInputShape,
  voucherInputShape,
  voucherUpdateShape,
} from "./schemas.js";

/** Draft types that can be created standalone (dunnings only exist as follow-ups, down-payment invoices not at all). */
const DRAFT_SHAPES = {
  invoice: invoiceInputShape,
  quotation: quotationInputShape,
  "credit-note": genericDocumentInputShape,
  "order-confirmation": genericDocumentInputShape,
  "delivery-note": genericDocumentInputShape,
} as const;
type DraftType = keyof typeof DRAFT_SHAPES;

const NO_CONFIRM =
  "Dieser Client kann keine Rückfrage anzeigen (MCP-Elicitation) – nichts ausgeführt. " +
  "Schreiben nur in einem Client mit Elicitation (Claude Code, Claude Desktop).";

const COMMIT_HINT = "Erst nach ausdrücklichem OK des Nutzers commit mit diesem Token aufrufen.";

function optional(shape: Record<string, z.ZodType>): Record<string, z.ZodType> {
  return Object.fromEntries(Object.entries(shape).map(([k, v]) => [k, v.optional()]));
}

function errorResult(ctx: ToolContext, message: string): CallToolResult {
  return { isError: true, content: [{ type: "text", text: ctx.info.header }, { type: "text", text: message }] };
}

/** Human-readable summary of a body: who, what, how much — then the full JSON. */
function preview(title: string, method: string, path: string, body: Record<string, unknown>, before?: Record<string, unknown>): string {
  const lines = [title, `Request: ${method} ${path}`];
  const address = body.address as { name?: string; contactId?: string } | undefined;
  if (address?.name || address?.contactId) lines.push(`Empfänger: ${address.name ?? `Kontakt ${address.contactId}`}`);
  const company = body.company as { name?: string } | undefined;
  const person = body.person as { firstName?: string; lastName?: string } | undefined;
  if (company?.name) lines.push(`Firma: ${company.name}`);
  if (person?.lastName) lines.push(`Person: ${[person.firstName, person.lastName].filter(Boolean).join(" ")}`);
  if (typeof body.voucherDate === "string") lines.push(`Datum: ${body.voucherDate.slice(0, 10)}`);
  const items = Array.isArray(body.lineItems) ? (body.lineItems as Array<Record<string, any>>) : [];
  let net = 0;
  for (const it of items) {
    const price = it.unitPrice?.netAmount ?? it.unitPrice?.grossAmount;
    const qty = it.quantity;
    if (typeof price === "number" && typeof qty === "number") net += price * qty;
    lines.push(`- ${it.name ?? it.type}${typeof qty === "number" ? ` | ${qty} ${it.unitName ?? ""} × ${price ?? "?"}` : ""}`);
  }
  if (items.length) lines.push(`Summe Positionen (netto bzw. lt. Preisart): ${net.toFixed(2)} EUR`);
  if (before) {
    lines.push("Änderungen:");
    for (const key of Object.keys(body)) {
      const a = JSON.stringify(before[key]);
      const b = JSON.stringify(body[key]);
      if (a !== b) lines.push(`- ${key}: ${a ?? "–"} → ${b}`);
    }
  }
  // Never truncated: commit executes exactly this body, so the user must be able to see all of it.
  lines.push("Vollständiger Request-Body:", JSON.stringify(body, null, 2));
  return lines.join("\n");
}

export function registerWrite(server: McpServer, ctx: ToolContext): void {
  const { client, info, pending } = ctx;

  const prepare = (
    name: string,
    text: string,
    inputSchema: z.ZodObject,
    build: (args: any) => Promise<{ op: Omit<PendingOp, "mandant" | "preview">; title: string; before?: Record<string, unknown> }>,
  ) =>
    server.registerTool(
      toolName(info.mandant, name),
      {
        description: describe(info, `${text} Schreibt NICHTS: liefert Vorschau und Token. ${COMMIT_HINT}`),
        inputSchema,
        annotations: RO,
      },
      async (args: unknown) => {
        const { op, title, before } = await build(args);
        const text = preview(title, op.method, op.path, op.body as Record<string, unknown>, before);
        const token = pending.put({ ...op, mandant: info.mandant, preview: `${info.header}\n${text}` });
        return {
          content: [
            { type: "text", text: info.header },
            { type: "text", text },
            { type: "text", text: `token: ${token} (gültig 10 Minuten, einmal verwendbar). ${COMMIT_HINT}` },
          ],
        };
      },
    );

  prepare("prepare_create_contact", "Neuen Kontakt vorbereiten.", z.object(contactInputShape), async (a) => ({
    title: "Kontakt anlegen",
    op: { operation: "create_contact", method: "POST", path: "/v1/contacts", body: { version: 0, ...a } },
  }));

  prepare(
    "prepare_update_contact",
    "Kontakt ändern (lädt den aktuellen Stand, verschmilzt die Felder, sperrt auf dessen version). " +
      "Kontakte mit mehreren geschäftlichen E-Mail-Adressen lehnt lexoffice per API ab.",
    z.object({ id: idParam, ...optional(contactUpdateShape) }),
    async ({ id, addresses, ...fields }) => {
      const current = await client.get<Record<string, unknown>>(`/v1/contacts/${id}`);
      const body = deepMergePatch(current, { ...fields, version: current.version });
      if (addresses !== undefined) body.addresses = mergeAddresses(current.addresses, addresses);
      return { title: `Kontakt ${id} ändern`, before: current, op: { operation: "update_contact", method: "PUT", path: `/v1/contacts/${id}`, body } };
    },
  );

  prepare("prepare_create_article", "Neuen Artikel vorbereiten.", z.object(articleInputShape), async (a) => ({
    title: "Artikel anlegen",
    op: { operation: "create_article", method: "POST", path: "/v1/articles", body: { ...a } },
  }));

  prepare(
    "prepare_update_article",
    "Artikel ändern (lädt den aktuellen Stand, sperrt auf dessen version).",
    z.object({ id: idParam, ...optional(articleUpdateShape) }),
    async ({ id, ...fields }) => {
      const current = await client.get<Record<string, unknown>>(`/v1/articles/${id}`);
      const body = deepMergePatch(current, { ...fields, version: current.version });
      return { title: `Artikel ${id} ändern`, before: current, op: { operation: "update_article", method: "PUT", path: `/v1/articles/${id}`, body } };
    },
  );

  const draftFields = optional({ ...invoiceInputShape, ...quotationInputShape, ...genericDocumentInputShape });
  prepare(
    "prepare_create_draft",
    "Verkaufsdokument als ENTWURF vorbereiten (invoice, quotation, credit-note, order-confirmation, delivery-note). " +
      "Wird nie abgeschlossen. Achtung: ein angelegter Entwurf ist per API weder änderbar noch löschbar – " +
      "Korrekturen nur in der lexoffice-Oberfläche. precedingSalesVoucherId legt ein Folgedokument an.",
    z.object({
      type: z.enum(Object.keys(DRAFT_SHAPES) as [DraftType, ...DraftType[]]),
      precedingSalesVoucherId: idParam.optional(),
      ...draftFields,
    }),
    async ({ type, precedingSalesVoucherId, ...fields }) => {
      const body = z.object(DRAFT_SHAPES[type as DraftType]).parse(fields) as Record<string, unknown>;
      const path = `/v1/${DOCUMENT_PATHS[type as DraftType]}` + (precedingSalesVoucherId ? `?precedingSalesVoucherId=${precedingSalesVoucherId}` : "");
      return { title: `Entwurf ${type} anlegen`, op: { operation: `create_draft:${type}`, method: "POST", path, body } };
    },
  );

  prepare(
    "prepare_create_voucher",
    "Buchhaltungsbeleg (z. B. Eingangsrechnung) vorbereiten.",
    z.object(voucherInputShape),
    async (a) => {
      const body: Record<string, unknown> = { version: 0, ...a };
      if (a.contactId) {
        delete body.contactName;
        body.useCollectiveContact = false;
      }
      return { title: "Beleg anlegen", op: { operation: "create_voucher", method: "POST", path: "/v1/vouchers", body } };
    },
  );

  prepare(
    "prepare_update_voucher",
    "Buchhaltungsbeleg ändern (lädt den aktuellen Stand, sperrt auf dessen version). Belege in festgeschriebenen " +
      "Zeiträumen lehnt lexoffice ab.",
    z.object({ id: idParam, ...optional(voucherUpdateShape) }),
    async ({ id, ...fields }) => {
      const current = await client.get<Record<string, unknown>>(`/v1/vouchers/${id}`);
      const body = deepMergePatch(current, { ...fields, version: current.version });
      return { title: `Beleg ${id} ändern`, before: current, op: { operation: "update_voucher", method: "PUT", path: `/v1/vouchers/${id}`, body } };
    },
  );

  server.registerTool(
    toolName(info.mandant, "commit"),
    {
      description: describe(
        info,
        "Führt einen mit prepare_* vorbereiteten Schreibvorgang aus – exakt den gezeigten Request. " +
          "NUR aufrufen, nachdem der Nutzer die Vorschau gesehen und ausdrücklich zugestimmt hat. " +
          "Der Server fragt den Nutzer vor dem Ausführen selbst noch einmal (Elicitation); ohne Ja wird nichts geschrieben.",
      ),
      inputSchema: z.object({ token: z.string().regex(/^[0-9a-f]{32}$/) }),
      annotations: DESTRUCTIVE,
    },
    async ({ token }: { token: string }, req: ServerContext) => {
      let op: PendingOp;
      try {
        op = pending.peek(token, info.mandant);
        const decision = await ctx.confirm(op.preview, req);
        if (typeof decision === "object") return decision.ask;
        if (decision === "unsupported") return errorResult(ctx, NO_CONFIRM);
        op = pending.take(token, info.mandant);
        if (decision === "no") return errorResult(ctx, "Vom Nutzer abgelehnt – nichts ausgeführt, Token verbraucht.");
      } catch (e) {
        if (e instanceof PendingError) return errorResult(ctx, e.message);
        throw e;
      }
      const [path, rawQuery] = op.path.split("?");
      const query = rawQuery ? Object.fromEntries(new URLSearchParams(rawQuery)) : undefined;
      try {
        const res = await client.request<{ id: string; version?: number }>(op.method, path!, { body: op.body, query, idempotent: false });
        ctx.log.write({ mandant: info.mandant, operation: op.operation, status: 200, resultId: res.id, outcome: "ok" });
        let summary = `Ausgeführt: ${op.operation}, id ${res.id}.`;
        if (op.operation.startsWith("create_draft:")) {
          // Read-back is informational only: the draft exists, a failure here must not look like a failed write.
          try {
            const doc = await client.get<{ voucherNumber?: string; voucherStatus?: string }>(`${path}/${res.id}`);
            summary += ` Nummer ${doc.voucherNumber ?? "–"}, Status ${doc.voucherStatus ?? "–"}.`;
          } catch {
            summary += " Entwurf angelegt; Nummer konnte nicht gelesen werden – nicht erneut anlegen.";
          }
        }
        return reply(info, res, summary);
      } catch (e) {
        const status = e instanceof LexwareApiError ? e.status : 0;
        const unknown = status === 0 || status >= 500;
        ctx.log.write({ mandant: info.mandant, operation: op.operation, status, outcome: unknown ? "unknown" : "error" });
        if (unknown) return errorResult(ctx, "Status unklar – in lexoffice prüfen, ob der Vorgang angelegt wurde. Nicht automatisch wiederholen.");
        if (status === 409) return errorResult(ctx, "Datensatz wurde inzwischen geändert – neu vorbereiten.");
        return errorResult(ctx, `lexoffice lehnt ab (HTTP ${status}): ${(e as Error).message}`);
      }
    },
  );
}
