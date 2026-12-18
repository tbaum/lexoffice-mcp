import { describe, expect, it } from "vitest";
import { ACME, callTool, fakeLexware, listTools, makeCtx, texts } from "./harness.js";

const draftInvoice = {
  type: "invoice",
  voucherDate: "2026-10-03T00:00:00.000+02:00",
  address: { contactId: "c-1" },
  lineItems: [{ type: "custom", name: "Support 09/2026", quantity: 2, unitName: "Stunde", unitPrice: { currency: "EUR", netAmount: 85, taxRatePercentage: 19 } }],
  totalPrice: { currency: "EUR" },
  taxConditions: { taxType: "net" },
  shippingConditions: { shippingType: "service", shippingDate: "2026-09-30T00:00:00.000+02:00" },
};

const tokenOf = (r: { content: Array<{ type: string; text?: string }> }) => {
  const m = texts(r).join("\n").match(/token: ([0-9a-f]{32})/);
  if (!m) throw new Error("no token in " + texts(r).join("\n"));
  return m[1];
};

describe("write tools", () => {
  it("mark prepare tools read-only and commit destructive", async () => {
    const tools = await listTools(makeCtx(fakeLexware({}).client).ctx);
    const prepare = tools.filter((t) => t.name.includes("_prepare_"));
    expect(prepare.map((t) => t.name).sort()).toEqual(
      [
        "prepare_create_article",
        "prepare_create_contact",
        "prepare_create_draft",
        "prepare_create_voucher",
        "prepare_update_article",
        "prepare_update_contact",
        "prepare_update_voucher",
      ].map((n) => `lexoffice_acme_${n}`),
    );
    for (const t of prepare) expect(t.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
    expect(tools.find((t) => t.name === "lexoffice_acme_commit")!.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true });
  });

  it("prepare sends nothing and commit posts exactly the prepared draft", async () => {
    const { client, requests } = fakeLexware({
      "POST /v1/invoices": () => ({ id: "inv-9", version: 0 }),
      "GET /v1/invoices/inv-9": () => ({ id: "inv-9", voucherNumber: "RE202610001", voucherStatus: "draft" }),
    });
    const { ctx, audit } = makeCtx(client);
    const p = await callTool(ctx, "lexoffice_acme_prepare_create_draft", draftInvoice);
    expect(p.isError).toBeFalsy();
    expect(texts(p)[0]).toBe("Mandant: Acme GmbH (acme)");
    expect(texts(p).join("\n")).toContain("Support 09/2026");
    expect(requests).toHaveLength(0);

    const c = await callTool(ctx, "lexoffice_acme_commit", { token: tokenOf(p) });
    expect(c.isError).toBeFalsy();
    const posts = requests.filter((r) => r.method === "POST");
    expect(posts).toHaveLength(1);
    expect(posts[0].path).toBe("/v1/invoices");
    expect(posts[0].query.has("finalize")).toBe(false);
    expect((posts[0].body as any).lineItems[0].name).toBe("Support 09/2026");
    expect(texts(c).join("\n")).toContain("RE202610001");
    expect(audit).toEqual([expect.objectContaining({ mandant: "acme", operation: "create_draft:invoice", outcome: "ok", resultId: "inv-9" })]);
  });

  it("refuse a second commit with the same token", async () => {
    const { client, requests } = fakeLexware({ "POST /v1/contacts": () => ({ id: "c-2", version: 1 }) });
    const { ctx } = makeCtx(client);
    const p = await callTool(ctx, "lexoffice_acme_prepare_create_contact", { roles: { customer: {} }, company: { name: "Test GmbH" } });
    const token = tokenOf(p);
    expect((await callTool(ctx, "lexoffice_acme_commit", { token })).isError).toBeFalsy();
    const again = await callTool(ctx, "lexoffice_acme_commit", { token });
    expect(again.isError).toBe(true);
    expect(texts(again).join("\n")).toContain("bereits verwendet");
    expect(requests.filter((r) => r.method === "POST")).toHaveLength(1);
  });

  it("retry a throttled commit", async () => {
    let n = 0;
    const { client, requests } = fakeLexware({
      "POST /v1/contacts": () => (++n === 1 ? new Response("{}", { status: 429, headers: { "retry-after": "1" } }) : { id: "c-3", version: 1 }),
    });
    const { ctx } = makeCtx(client);
    const p = await callTool(ctx, "lexoffice_acme_prepare_create_contact", { roles: { vendor: {} }, company: { name: "X GmbH" } });
    const c = await callTool(ctx, "lexoffice_acme_commit", { token: tokenOf(p) });
    expect(c.isError).toBeFalsy();
    expect(requests.filter((r) => r.method === "POST")).toHaveLength(2);
  });

  it("report an ambiguous server error as unknown and never replay the POST", async () => {
    const { client, requests } = fakeLexware({ "POST /v1/contacts": () => new Response("{}", { status: 503 }) });
    const { ctx, audit } = makeCtx(client);
    const p = await callTool(ctx, "lexoffice_acme_prepare_create_contact", { roles: { vendor: {} }, company: { name: "X GmbH" } });
    const c = await callTool(ctx, "lexoffice_acme_commit", { token: tokenOf(p) });
    expect(c.isError).toBe(true);
    expect(texts(c).join("\n")).toContain("Status unklar – in lexoffice prüfen");
    expect(requests.filter((r) => r.method === "POST")).toHaveLength(1);
    expect(audit[0]).toMatchObject({ outcome: "unknown", status: 503 });
  });

  it("update merges over the current contact and pins its version", async () => {
    const current = { id: "c-1", version: 4, roles: { customer: { number: 10001 } }, company: { name: "Kunde GmbH", vatRegistrationId: "" }, note: "alt" };
    const { client, requests } = fakeLexware({
      "GET /v1/contacts/c-1": () => current,
      "PUT /v1/contacts/c-1": () => ({ id: "c-1", version: 5 }),
    });
    const { ctx } = makeCtx(client);
    const p = await callTool(ctx, "lexoffice_acme_prepare_update_contact", { id: "c-1", company: { vatRegistrationId: "DE123456789" } });
    expect(texts(p).join("\n")).toContain("DE123456789");
    await callTool(ctx, "lexoffice_acme_commit", { token: tokenOf(p) });
    const put = requests.find((r) => r.method === "PUT")!;
    expect(put.body).toMatchObject({ version: 4, note: "alt", company: { name: "Kunde GmbH", vatRegistrationId: "DE123456789" } });
  });

  it("explain a version conflict and ask to prepare again", async () => {
    const { client } = fakeLexware({
      "GET /v1/contacts/c-1": () => ({ id: "c-1", version: 4, company: { name: "Kunde GmbH" } }),
      "PUT /v1/contacts/c-1": () => new Response(JSON.stringify({ message: "conflict" }), { status: 409 }),
    });
    const { ctx, audit } = makeCtx(client);
    const p = await callTool(ctx, "lexoffice_acme_prepare_update_contact", { id: "c-1", note: "neu" });
    const c = await callTool(ctx, "lexoffice_acme_commit", { token: tokenOf(p) });
    expect(c.isError).toBe(true);
    expect(texts(c).join("\n")).toContain("inzwischen geändert – neu vorbereiten");
    expect(audit[0]).toMatchObject({ outcome: "error", status: 409 });
  });

  it("keep payload and key out of the audit line", async () => {
    const lines: string[] = [];
    const { client } = fakeLexware({ "POST /v1/contacts": () => ({ id: "c-4", version: 1 }) });
    const { ctx } = makeCtx(client);
    ctx.log = { write: (e) => lines.push(JSON.stringify(e)) };
    const p = await callTool(ctx, "lexoffice_acme_prepare_create_contact", { roles: { vendor: {} }, company: { name: "Geheim GmbH" } });
    await callTool(ctx, "lexoffice_acme_commit", { token: tokenOf(p) });
    expect(lines).toHaveLength(1);
    expect(lines[0]).not.toContain("Geheim GmbH");
    expect(lines[0]).not.toContain("test-api-key");
  });
  it("report a created draft as success even when the read-back fails", async () => {
    const { client, requests } = fakeLexware({
      "POST /v1/invoices": () => ({ id: "inv-7", version: 0 }),
      "GET /v1/invoices/inv-7": () => new Response("{}", { status: 404 }),
    });
    const { ctx, audit } = makeCtx(client);
    const p = await callTool(ctx, "lexoffice_acme_prepare_create_draft", draftInvoice);
    const c = await callTool(ctx, "lexoffice_acme_commit", { token: tokenOf(p) });
    expect(c.isError).toBeFalsy();
    expect(texts(c).join("\n")).toContain("inv-7");
    expect(audit).toEqual([expect.objectContaining({ outcome: "ok", resultId: "inv-7" })]);
    expect(requests.filter((r) => r.method === "POST")).toHaveLength(1);
  });

  it("show method, full path and every field in the preview", async () => {
    const { client } = fakeLexware({});
    const { ctx } = makeCtx(client);
    const many = Array.from({ length: 40 }, (_, i) => ({ type: "custom", name: `Position ${i}`, quantity: 1, unitName: "Stück", unitPrice: { currency: "EUR", netAmount: 10, taxRatePercentage: 19 } }));
    const p = await callTool(ctx, "lexoffice_acme_prepare_create_draft", {
      ...draftInvoice,
      precedingSalesVoucherId: "q-1",
      lineItems: many,
      remark: "LETZTES-FELD",
    });
    const t = texts(p).join("\n");
    expect(t).toContain("POST /v1/invoices?precedingSalesVoucherId=q-1");
    expect(t).toContain("LETZTES-FELD");
    expect(t).not.toContain("gekürzt");
  });
  it("report a transport failure during an update commit as unknown", async () => {
    const { client, requests } = fakeLexware({
      "GET /v1/contacts/c-1": () => ({ id: "c-1", version: 4, company: { name: "Kunde GmbH" } }),
      "PUT /v1/contacts/c-1": () => { throw new TypeError("fetch failed"); },
    });
    const { ctx, audit } = makeCtx(client);
    const p = await callTool(ctx, "lexoffice_acme_prepare_update_contact", { id: "c-1", note: "neu" });
    const c = await callTool(ctx, "lexoffice_acme_commit", { token: tokenOf(p) });
    expect(c.isError).toBe(true);
    expect(texts(c).join("\n")).toContain("Status unklar");
    expect(requests.filter((r) => r.method === "PUT")).toHaveLength(1);
    expect(audit[0]).toMatchObject({ outcome: "unknown", status: 0 });
  });
});

describe("commit asks the user first", () => {
  const contact = { roles: { vendor: {} }, company: { name: "X GmbH" } };

  it("shows the prepared preview in the question", async () => {
    const { client } = fakeLexware({ "POST /v1/contacts": () => ({ id: "c-9" }) });
    const { ctx, asked } = makeCtx(client);
    const p = await callTool(ctx, "lexoffice_acme_prepare_create_contact", contact);
    await callTool(ctx, "lexoffice_acme_commit", { token: tokenOf(p) });
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain("Mandant: Acme GmbH (acme)");
    expect(asked[0]).toContain("X GmbH");
  });

  it("writes nothing and uses the token up when the user declines", async () => {
    const { client, requests } = fakeLexware({ "POST /v1/contacts": () => ({ id: "c-9" }) });
    const { ctx, audit } = makeCtx(client, ACME, "no");
    const p = await callTool(ctx, "lexoffice_acme_prepare_create_contact", contact);
    const c = await callTool(ctx, "lexoffice_acme_commit", { token: tokenOf(p) });
    expect(c.isError).toBe(true);
    expect(texts(c).join(" ")).toContain("abgelehnt");
    expect(requests.filter((r) => r.method !== "GET")).toEqual([]);
    expect(audit).toEqual([]);
    expect(texts(await callTool(ctx, "lexoffice_acme_commit", { token: tokenOf(p) })).join(" ")).toContain("bereits verwendet");
  });

  it("refuses to write when the client cannot ask, and keeps the token", async () => {
    const { client, requests } = fakeLexware({ "POST /v1/contacts": () => ({ id: "c-9" }) });
    const { ctx } = makeCtx(client, ACME, "unsupported");
    const p = await callTool(ctx, "lexoffice_acme_prepare_create_contact", contact);
    const c = await callTool(ctx, "lexoffice_acme_commit", { token: tokenOf(p) });
    expect(texts(c).join(" ")).toContain("keine Rückfrage");
    expect(requests.filter((r) => r.method !== "GET")).toEqual([]);
    expect(ctx.pending.peek(tokenOf(p), "acme").operation).toBe("create_contact");
  });
});
