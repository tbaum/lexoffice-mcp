import { describe, expect, it } from "vitest";
import { PendingError, PendingStore, type PendingOp } from "../src/pending.js";

const op = (): PendingOp => ({
  mandant: "acme",
  operation: "create_contact",
  method: "POST",
  path: "/v1/contacts",
  body: { roles: { customer: {} }, company: { name: "Test GmbH" } },
  preview: "Kontakt Test GmbH anlegen",
});

function store(start = 0) {
  let t = start;
  const s = new PendingStore({ now: () => t });
  return { s, advance: (ms: number) => (t += ms) };
}

describe("PendingStore", () => {
  it("returns the stored operation once", () => {
    const { s } = store();
    const token = s.put(op());
    expect(token).toMatch(/^[0-9a-f]{32}$/);
    expect(s.take(token, "acme")).toEqual(op());
  });

  it("is not affected by mutating the original after put", () => {
    const { s } = store();
    const o = op();
    const token = s.put(o);
    (o.body as { company: { name: string } }).company.name = "Andere GmbH";
    expect((s.take(token, "acme").body as { company: { name: string } }).company.name).toBe("Test GmbH");
  });

  it("refuses a second take", () => {
    const { s } = store();
    const token = s.put(op());
    s.take(token, "acme");
    expect(() => s.take(token, "acme")).toThrow(expect.objectContaining({ reason: "used" }));
  });

  it("expires after the TTL", () => {
    const { s, advance } = store();
    const token = s.put(op());
    advance(600_001);
    expect(() => s.take(token, "acme")).toThrow(expect.objectContaining({ reason: "expired" }));
  });

  it("rejects unknown tokens", () => {
    const { s } = store();
    expect(() => s.take("0".repeat(32), "acme")).toThrow(PendingError);
    expect(() => s.take("0".repeat(32), "acme")).toThrow(expect.objectContaining({ reason: "unknown" }));
  });

  it("rejects a token for the other Mandant without consuming it", () => {
    const { s } = store();
    const token = s.put(op());
    expect(() => s.take(token, "beta")).toThrow(expect.objectContaining({ reason: "wrong-mandant" }));
    expect(s.take(token, "acme").operation).toBe("create_contact");
  });

  it("drops expired entries on put", () => {
    const { s, advance } = store();
    for (let i = 0; i < 5; i++) s.put(op());
    advance(600_001);
    s.put(op());
    expect(s.size).toBe(1);
  });
  it("drops expired entries on take as well", () => {
    const { s, advance } = store();
    const old = s.put(op());
    for (let i = 0; i < 4; i++) s.put(op());
    advance(600_001);
    expect(() => s.take(old, "acme")).toThrow(expect.objectContaining({ reason: "expired" }));
    expect(s.size).toBe(0);
  });
});

describe("PendingStore.peek", () => {
  it("validates without using the token up", () => {
    const { s } = store();
    const token = s.put(op());
    expect(s.peek(token, "acme").operation).toBe("create_contact");
    expect(s.take(token, "acme").operation).toBe("create_contact");
    expect(() => s.peek(token, "acme")).toThrow(expect.objectContaining({ reason: "used" }));
  });

  it("applies the same checks as take", () => {
    const { s, advance } = store();
    const token = s.put(op());
    expect(() => s.peek(token, "beta")).toThrow(expect.objectContaining({ reason: "wrong-mandant" }));
    advance(600_001);
    expect(() => s.peek(token, "acme")).toThrow(PendingError);
  });
});
