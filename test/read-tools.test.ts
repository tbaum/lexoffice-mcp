import { describe, expect, it } from "vitest";
import { MANDANT_RULE } from "../src/tools/registry.js";
import { ACME, callTool, fakeLexware, listTools, makeCtx, texts } from "./harness.js";

const READ_TOOLS = [
  "get_profile",
  "list_vouchers",
  "get_voucher",
  "get_document",
  "get_document_pdf",
  "get_voucher_file",
  "get_payment",
  "list_contacts",
  "get_contact",
  "list_articles",
  "get_article",
  "list_recurring_templates",
  "get_recurring_template",
  "list_posting_categories",
  "list_payment_conditions",
  "list_print_layouts",
  "list_countries",
];

describe("read tools", () => {
  it("prefix every tool with the Mandant and carry the Mandant rule", async () => {
    const { ctx } = makeCtx(fakeLexware({}).client);
    const tools = await listTools(ctx);
    for (const t of tools) {
      expect(t.name).toMatch(/^lexoffice_acme_[a-z_]+$/);
      expect(t.description).toContain(MANDANT_RULE);
      expect(t.description).toContain("Acme GmbH");
    }
    const names = tools.map((t) => t.name);
    for (const r of READ_TOOLS) {
      expect(names).toContain(`lexoffice_acme_${r}`);
      expect(tools.find((t) => t.name === `lexoffice_acme_${r}`)!.annotations).toMatchObject({
        readOnlyHint: true,
        destructiveHint: false,
      });
    }
  });

  it("start every result with the Mandant header", async () => {
    const { client } = fakeLexware({ "GET /v1/profile": () => ({ companyName: "Acme GmbH" }) });
    const r = await callTool(makeCtx(client).ctx, "lexoffice_acme_get_profile", {});
    expect(r.isError).toBeFalsy();
    expect(texts(r)[0]).toBe(ACME.header);
  });

  it("join several voucher types into one comma-separated filter", async () => {
    const { client, requests } = fakeLexware({
      "GET /v1/voucherlist": () => ({ content: [], totalPages: 0, totalElements: 0, number: 0, size: 25 }),
    });
    const r = await callTool(makeCtx(client).ctx, "lexoffice_acme_list_vouchers", {
      voucherType: ["invoice", "creditnote"],
      voucherStatus: ["open"],
    });
    expect(r.isError).toBeFalsy();
    expect(requests[0].query.get("voucherType")).toBe("invoice,creditnote");
    expect(requests[0].query.get("voucherStatus")).toBe("open");
    expect(texts(r)[0]).toBe(ACME.header);
  });

  it("HTML-encode contact search names", async () => {
    const { client, requests } = fakeLexware({ "GET /v1/contacts": () => ({ content: [] }) });
    await callTool(makeCtx(client).ctx, "lexoffice_acme_list_contacts", { name: "Müller & Co" });
    expect(requests[0].query.get("name")).toBe("Müller &amp; Co");
  });

  it("map a document type to its endpoint", async () => {
    const { client, requests } = fakeLexware({ "GET /v1/credit-notes/abc": () => ({ id: "abc" }) });
    const r = await callTool(makeCtx(client).ctx, "lexoffice_acme_get_document", { type: "credit-note", id: "abc" });
    expect(r.isError).toBeFalsy();
    expect(requests.map((q) => q.path)).toEqual(["/v1/credit-notes/abc"]);
  });

  it("reject an unknown document type without calling the API", async () => {
    const { client, requests } = fakeLexware({});
    const r = await callTool(makeCtx(client).ctx, "lexoffice_acme_get_document", { type: "letter", id: "abc" });
    expect(r.isError).toBe(true);
    expect(requests).toHaveLength(0);
  });

  it("return a document PDF as an embedded resource", async () => {
    const { client, requests } = fakeLexware({
      "GET /v1/invoices/inv1/document": () => ({ documentFileId: "file1" }),
      "GET /v1/files/file1": () => new Response(Buffer.from("%PDF-1.7"), { status: 200, headers: { "content-type": "application/pdf" } }),
    });
    const r = await callTool(makeCtx(client).ctx, "lexoffice_acme_get_document_pdf", { type: "invoice", id: "inv1" });
    expect(requests.map((q) => q.path)).toEqual(["/v1/invoices/inv1/document", "/v1/files/file1"]);
    const res = r.content.find((c) => c.type === "resource")!.resource;
    expect(res).toMatchObject({ mimeType: "application/pdf", uri: "lexoffice://acme/files/file1" });
    expect(Buffer.from(res.blob, "base64").toString()).toBe("%PDF-1.7");
  });

  it("refuse an id that tries to escape the path", async () => {
    const { client, requests } = fakeLexware({});
    const r = await callTool(makeCtx(client).ctx, "lexoffice_acme_get_contact", { id: "../profile" });
    expect(r.isError).toBe(true);
    expect(requests).toHaveLength(0);
  });
});
