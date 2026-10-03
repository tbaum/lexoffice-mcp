import { describe, expect, it } from "vitest";
import { ConfigError, loadConfig } from "../src/config.js";

const valid = {
  MANDANT: "acme",
  EXPECTED_COMPANY_NAME: "Acme GmbH",
  LEXOFFICE_API_KEY: "secret-key-value",
  RESOURCE_URL: "https://lexoffice-a.example.com/mcp",
  OAUTH_ISSUER: "https://auth.example.com",
  OAUTH_JWKS_URL: "https://auth.example.com/.well-known/jwks.json",
  OAUTH_REQUIRED_SCOPE: "lexoffice:acme",
};

describe("loadConfig", () => {
  it("reads a complete environment", () => {
    const cfg = loadConfig(valid);
    expect(cfg).toMatchObject({ mandant: "acme", expectedCompanyName: "Acme GmbH", port: 8080, debug: false });
  });

  it("names a missing variable without leaking the API key", () => {
    const { OAUTH_ISSUER: _, ...rest } = valid;
    expect(() => loadConfig(rest)).toThrow(ConfigError);
    expect(() => loadConfig(rest)).toThrow(/OAUTH_ISSUER/);
    try {
      loadConfig({ ...rest, MANDANT: "nope" });
    } catch (e) {
      expect(String((e as Error).message)).not.toContain("secret-key-value");
    }
  });

  it("rejects an unknown Mandant", () => {
    expect(() => loadConfig({ ...valid, MANDANT: "foo" })).toThrow(/MANDANT/);
  });

  it("rejects a resource URL with trailing slash or without https", () => {
    expect(() => loadConfig({ ...valid, RESOURCE_URL: valid.RESOURCE_URL + "/" })).toThrow(/RESOURCE_URL/);
    expect(() => loadConfig({ ...valid, RESOURCE_URL: "http://x.example.com/mcp" })).toThrow(/RESOURCE_URL/);
  });
});
