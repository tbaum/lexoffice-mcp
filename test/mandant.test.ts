import { describe, expect, it } from "vitest";
import { LexwareClient } from "../src/lexware/client.js";
import { MandantMismatchError, verifyMandant } from "../src/mandant.js";
import { loadConfig } from "../src/config.js";

const cfg = loadConfig({
  MANDANT: "acme",
  EXPECTED_COMPANY_NAME: "Acme GmbH",
  LEXOFFICE_API_KEY: "k",
  RESOURCE_URL: "https://lexoffice-a.example.com/mcp",
  OAUTH_ISSUER: "https://auth.example.com",
  OAUTH_JWKS_URL: "https://auth.example.com/jwks",
  OAUTH_REQUIRED_SCOPE: "lexoffice:acme",
});

function clientReturning(profile: object) {
  const fetchFn = (async () =>
    new Response(JSON.stringify(profile), { status: 200, headers: { "content-type": "application/json" } })) as typeof fetch;
  return new LexwareClient({ baseUrl: "https://api.lexware.io", apiKey: "k", fetchFn });
}

describe("verifyMandant", () => {
  it("accepts the expected company and builds the header line", async () => {
    const info = await verifyMandant(clientReturning({ organizationId: "org-1", companyName: "Acme GmbH" }), cfg);
    expect(info).toEqual({ mandant: "acme", companyName: "Acme GmbH", organizationId: "org-1", header: "Mandant: Acme GmbH (acme)" });
  });

  it("refuses a key that belongs to the other company", async () => {
    const p = verifyMandant(clientReturning({ organizationId: "org-2", companyName: "Beta GmbH" }), cfg);
    await expect(p).rejects.toThrow(MandantMismatchError);
    await expect(p).rejects.toThrow(/Beta GmbH.*Acme GmbH|Acme GmbH.*Beta GmbH/);
  });
});
