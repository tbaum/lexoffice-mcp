import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod";
import { encodeSearchFilter } from "../lexware/search.js";
import { VOUCHER_STATUSES, VOUCHER_TYPES } from "../lexware/types.js";
import { describe, idParam, reply, RO, toolName, type ToolContext } from "./registry.js";
import { pageParam, sizeParam } from "./schemas.js";

/** Document type → REST collection. */
export const DOCUMENT_PATHS = {
  invoice: "invoices",
  quotation: "quotations",
  "credit-note": "credit-notes",
  "order-confirmation": "order-confirmations",
  "delivery-note": "delivery-notes",
  dunning: "dunnings",
  "down-payment-invoice": "down-payment-invoices",
} as const;
export type DocumentType = keyof typeof DOCUMENT_PATHS;
const documentType = z.enum(Object.keys(DOCUMENT_PATHS) as [DocumentType, ...DocumentType[]]);

const dateParam = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "yyyy-mm-dd")
  .optional();

export function registerRead(server: McpServer, ctx: ToolContext): void {
  const { client, info } = ctx;
  const tool = (
    name: string,
    text: string,
    inputSchema: z.ZodObject,
    handler: (args: any) => Promise<{ data: unknown; summary?: string } | ReturnType<typeof reply>>,
  ) =>
    server.registerTool(
      toolName(info.mandant, name),
      { description: describe(info, text), inputSchema, annotations: RO },
      async (args: unknown) => {
        const out = await handler(args);
        return "content" in out ? out : reply(info, out.data, out.summary);
      },
    );

  const empty = z.object({});

  tool("get_profile", "Organisationsprofil (Firmenname, Steuerart, Einstellungen).", empty, async () => ({
    data: await client.get("/v1/profile"),
  }));

  tool(
    "list_vouchers",
    "Belegliste aller Belege (Rechnungen, Gutschriften, Eingangsbelege, Angebote …), paginiert. " +
      "voucherType/voucherStatus als Liste, Standard 'any'. voucherNumber findet nur die exakte Nummer.",
    z.object({
      voucherType: z.array(z.enum(VOUCHER_TYPES)).min(1).default(["any"]),
      voucherStatus: z.array(z.enum(VOUCHER_STATUSES)).min(1).default(["any"]),
      contactId: idParam.optional(),
      voucherNumber: z.string().optional(),
      voucherDateFrom: dateParam,
      voucherDateTo: dateParam,
      updatedDateFrom: dateParam,
      updatedDateTo: dateParam,
      archived: z.boolean().optional(),
      page: pageParam,
      size: sizeParam,
    }),
    async (a) => ({
      data: await client.get("/v1/voucherlist", {
        voucherType: a.voucherType.join(","),
        voucherStatus: a.voucherStatus.join(","),
        contactId: a.contactId,
        voucherNumber: a.voucherNumber,
        voucherDateFrom: a.voucherDateFrom,
        voucherDateTo: a.voucherDateTo,
        updatedDateFrom: a.updatedDateFrom,
        updatedDateTo: a.updatedDateTo,
        archived: a.archived,
        page: a.page,
        size: a.size,
      }),
    }),
  );

  tool(
    "get_voucher",
    "Buchhaltungsbeleg (z. B. Eingangsrechnung) mit Beträgen, Kategorie und Dateiliste. Positionstexte stehen nur im PDF.",
    z.object({ id: idParam }),
    async ({ id }) => ({ data: await client.get(`/v1/vouchers/${id}`) }),
  );

  tool(
    "get_document",
    "Verkaufsdokument lesen: invoice, quotation, credit-note, order-confirmation, delivery-note, dunning, down-payment-invoice.",
    z.object({ type: documentType, id: idParam }),
    async ({ type, id }) => ({ data: await client.get(`/v1/${DOCUMENT_PATHS[type as DocumentType]}/${id}`) }),
  );

  tool(
    "get_document_pdf",
    "PDF eines Verkaufsdokuments (nur für abgeschlossene, nicht für Entwürfe).",
    z.object({ type: documentType, id: idParam }),
    async ({ type, id }) => {
      const doc = await client.get<{ documentFileId: string }>(`/v1/${DOCUMENT_PATHS[type as DocumentType]}/${id}/document`);
      return fileReply(ctx, doc.documentFileId, "application/pdf");
    },
  );

  tool(
    "get_voucher_file",
    "Datei (PDF/Bild) eines Buchhaltungsbelegs; index wählt die Datei aus files[] (Standard 0).",
    z.object({ id: idParam, index: z.number().int().min(0).default(0) }),
    async ({ id, index }) => {
      const v = await client.get<{ files?: string[] }>(`/v1/vouchers/${id}`);
      const fileId = v.files?.[index];
      if (!fileId) throw new Error(`Beleg ${id} hat keine Datei an Position ${index}.`);
      return fileReply(ctx, idParam.parse(fileId), "*/*");
    },
  );

  tool("get_payment", "Zahlungsstatus eines Belegs inkl. Ausgleichsposten.", z.object({ id: idParam }), async ({ id }) => ({
    data: await client.get(`/v1/payments/${id}`),
  }));

  tool(
    "list_contacts",
    "Kontakte suchen (name/email als Teilstring, number exakt), paginiert.",
    z.object({
      name: z.string().min(3).optional(),
      email: z.string().min(3).optional(),
      number: z.number().int().optional(),
      customer: z.boolean().optional(),
      vendor: z.boolean().optional(),
      page: pageParam,
      size: sizeParam,
    }),
    async (a) => ({
      data: await client.get("/v1/contacts", {
        name: encodeSearchFilter(a.name),
        email: encodeSearchFilter(a.email),
        number: a.number,
        customer: a.customer,
        vendor: a.vendor,
        page: a.page,
        size: a.size,
      }),
    }),
  );

  tool("get_contact", "Einzelnen Kontakt lesen.", z.object({ id: idParam }), async ({ id }) => ({
    data: await client.get(`/v1/contacts/${id}`),
  }));

  tool(
    "list_articles",
    "Artikel suchen, paginiert.",
    z.object({
      articleNumber: z.string().optional(),
      gtin: z.string().optional(),
      type: z.enum(["PRODUCT", "SERVICE"]).optional(),
      page: pageParam,
      size: sizeParam,
    }),
    async (a) => ({ data: await client.get("/v1/articles", { ...a }) }),
  );

  tool("get_article", "Einzelnen Artikel lesen.", z.object({ id: idParam }), async ({ id }) => ({
    data: await client.get(`/v1/articles/${id}`),
  }));

  tool("list_recurring_templates", "Vorlagen für wiederkehrende Rechnungen, paginiert.", z.object({ page: pageParam, size: sizeParam }), async (a) => ({
    data: await client.get("/v1/recurring-templates", { ...a }),
  }));

  tool("get_recurring_template", "Einzelne Vorlage für wiederkehrende Rechnungen.", z.object({ id: idParam }), async ({ id }) => ({
    data: await client.get(`/v1/recurring-templates/${id}`),
  }));

  for (const [name, path, text] of [
    ["list_posting_categories", "/v1/posting-categories", "Buchungskategorien (für Belege)."],
    ["list_payment_conditions", "/v1/payment-conditions", "Zahlungsbedingungen."],
    ["list_print_layouts", "/v1/print-layouts", "Drucklayouts."],
    ["list_countries", "/v1/countries", "Länder mit Steuerklassifikation."],
  ] as const) {
    tool(name, text, empty, async () => ({ data: await client.get(path) }));
  }
}

async function fileReply(ctx: ToolContext, fileId: string, accept: string) {
  const { data, contentType } = await ctx.client.getBinary(`/v1/files/${fileId}`, accept);
  const r = reply(ctx.info, undefined, `Datei ${fileId} (${contentType}, ${data.length} Bytes).`);
  r.content.push({
    type: "resource",
    resource: { uri: `lexoffice://${ctx.info.mandant}/files/${fileId}`, mimeType: contentType, blob: data.toString("base64") },
  });
  return r;
}
