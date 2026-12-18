import { describe, expect, it } from "vitest";
import { ConfigError, loadConfig } from "../src/config.js";

const valid = {
  MANDANT: "acme",
  EXPECTED_COMPANY_NAME: "Acme GmbH",
  LEXOFFICE_API_KEY: "secret-key-value",
};

describe("loadConfig", () => {
  it("reads a complete environment", () => {
    expect(loadConfig(valid)).toEqual({ mandant: "acme", expectedCompanyName: "Acme GmbH", apiKey: "secret-key-value", debug: false });
  });

  it.each(["MANDANT", "EXPECTED_COMPANY_NAME", "LEXOFFICE_API_KEY"])("requires %s", (name) => {
    expect(() => loadConfig({ ...valid, [name]: " " })).toThrow(new RegExp(`${name} is missing`));
  });

  it("never puts the API key into an error message", () => {
    try {
      loadConfig({ ...valid, MANDANT: "Nope!" });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ConfigError);
      expect((e as Error).message).not.toContain("secret-key-value");
    }
  });

  it.each(["meinefirma", "acme2", "a"])("accepts any company slug like %s", (mandant) => {
    expect(loadConfig({ ...valid, MANDANT: mandant }).mandant).toBe(mandant);
  });

  it.each(["Acme", "2acme", "acme-gmbh", "meine_firma", "a".repeat(25)])("rejects a slug unfit for tool names: %s", (mandant) => {
    expect(() => loadConfig({ ...valid, MANDANT: mandant })).toThrow(/MANDANT/);
  });
});
