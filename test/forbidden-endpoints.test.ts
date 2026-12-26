import { describe, expect, it } from "vitest";
import { callTool, fakeLexware, listTools, makeCtx, texts } from "./harness.js";

/** Valid example input for every tool, so the whole surface can be driven. */
const EXAMPLES: Record<string, object> = {
  get_profile: {},
  list_vouchers: {},
  get_voucher: { id: "v-1" },
  get_document: { type: "invoice", id: "d-1" },
  get_document_pdf: { type: "invoice", id: "d-1" },
  get_voucher_file: { id: "v-1" },
  get_payment: { id: "d-1" },
  list_contacts: {},
  get_contact: { id: "c-1" },
  list_articles: {},
  get_article: { id: "a-1" },
  list_recurring_templates: {},
  get_recurring_template: { id: "r-1" },
  list_posting_categories: {},
  list_payment_conditions: {},
  list_print_layouts: {},
  list_countries: {},
  prepare_create_contact: { roles: { customer: {} }, company: { name: "A GmbH" } },
  prepare_update_contact: { id: "c-1", note: "x" },
  prepare_create_article: { title: "Stunde", type: "SERVICE", unitName: "Stunde", price: { netPrice: 85, leadingPrice: "NET", taxRate: 19 } },
  prepare_update_article: { id: "a-1", title: "Stunde neu" },
  prepare_create_draft: { type: "quotation", voucherDate: "2026-10-03T00:00:00.000+02:00", expirationDate: "2026-10-31T00:00:00.000+01:00", address: { contactId: "c-1" }, lineItems: [{ type: "text", name: "x" }], totalPrice: { currency: "EUR" }, taxConditions: { taxType: "net" } },
  prepare_create_voucher: { type: "purchaseinvoice", voucherDate: "2026-10-01", totalGrossAmount: 119, totalTaxAmount: 19, taxType: "gross", voucherItems: [{ amount: 119, taxAmount: 19, taxRatePercent: 19, categoryId: "cat-1" }] },
  prepare_update_voucher: { id: "v-1", remark: "x" },
};

describe("tool surface", () => {
  it("never finalizes, deletes, subscribes webhooks or uploads files", async () => {
    const any = () => ({ id: "x-1", version: 1, files: ["f-1"], documentFileId: "f-1", content: [] });
    const routes = new Proxy({} as Record<string, () => object>, {
      get: (_t, key: string) => (key.startsWith("GET /v1/files/") ? () => new Response("x", { status: 200 }) : any),
    });
    const { client, requests } = fakeLexware(routes);
    const { ctx } = makeCtx(client);
    const tools = await listTools(ctx);
    for (const t of tools) {
      const short = t.name.replace("lexoffice_acme_", "");
      if (short === "commit" || short === "confirm_card") continue;
      expect(EXAMPLES, `example missing for ${short}`).toHaveProperty(short);
      const r = await callTool(ctx, t.name, EXAMPLES[short]);
      expect(r.isError, `${short}: ${texts(r).join(" ")}`).toBeFalsy();
      const token = texts(r).join("\n").match(/token: ([0-9a-f]{32})/)?.[1];
      if (token) expect((await callTool(ctx, "lexoffice_acme_commit", { token })).isError).toBeFalsy();
    }
    expect(requests.length).toBeGreaterThan(20);
    for (const q of requests) {
      expect(q.query.has("finalize"), q.path).toBe(false);
      expect(q.method).not.toBe("DELETE");
      expect(q.path).not.toMatch(/event-subscriptions/);
      expect(q.method === "POST" && q.path.startsWith("/v1/files")).toBe(false);
    }
  });
});
