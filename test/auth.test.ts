import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { beforeAll, describe, expect, it } from "vitest";
import { AuthError, challenge, createVerifier, protectedResourceMetadata } from "../src/auth.js";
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

let sign: (claims: Record<string, unknown>, opts?: { exp?: string; key?: "good" | "other"; typ?: string | null }) => Promise<string>;
let verify: ReturnType<typeof createVerifier>;

beforeAll(async () => {
  const good = await generateKeyPair("RS256");
  const other = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(good.publicKey)), kid: "k1", alg: "RS256" };
  verify = createVerifier(cfg, createLocalJWKSet({ keys: [jwk] }));
  sign = (claims, opts = {}) =>
    new SignJWT({ scope: "lexoffice:acme", ...claims })
      .setProtectedHeader(opts.typ === null ? { alg: "RS256", kid: "k1" } : { alg: "RS256", kid: "k1", typ: opts.typ ?? "at+jwt" })
      .setIssuer((claims.iss as string) ?? cfg.issuer)
      .setAudience((claims.aud as string) ?? cfg.resourceUrl)
      .setSubject("thomas")
      .setIssuedAt()
      .setExpirationTime(opts.exp ?? "5m")
      .sign(opts.key === "other" ? other.privateKey : good.privateKey);
});

const rejects = async (header: string | undefined, status: 401 | 403) => {
  const err = await verify(header).then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(AuthError);
  expect((err as AuthError).status).toBe(status);
};

describe("access token verification", () => {
  it("accepts a valid token and returns subject and scopes", async () => {
    await expect(verify(`Bearer ${await sign({})}`)).resolves.toEqual({ sub: "thomas", scopes: ["lexoffice:acme"] });
  });
  it("rejects a missing header", () => rejects(undefined, 401));
  it("rejects a non-bearer scheme", () => rejects("Basic dGhvbWFzOng=", 401));
  it("rejects a foreign signature", async () => rejects(`Bearer ${await sign({}, { key: "other" })}`, 401));
  it("rejects a token for the other connector", async () =>
    rejects(`Bearer ${await sign({ aud: "https://lexoffice-b.example.com/mcp" })}`, 401));
  it("rejects an expired token", async () => rejects(`Bearer ${await sign({}, { exp: "-1m" })}`, 401));
  it("rejects a foreign issuer", async () => rejects(`Bearer ${await sign({ iss: "https://evil.example.com" })}`, 401));
  it("rejects an ID-style token without typ at+jwt (ForwardAuth tokens)", async () =>
    rejects(`Bearer ${await sign({}, { typ: null })}`, 401));
  it("rejects a token typed as plain JWT", async () => rejects(`Bearer ${await sign({}, { typ: "JWT" })}`, 401));
  it("rejects a token without the Mandant scope", async () => rejects(`Bearer ${await sign({ scope: "lexoffice:beta" })}`, 403));
});

describe("discovery", () => {
  it("publishes protected resource metadata", () => {
    expect(protectedResourceMetadata(cfg)).toEqual({
      resource: "https://lexoffice-a.example.com/mcp",
      authorization_servers: ["https://auth.example.com"],
      scopes_supported: ["lexoffice:acme"],
      bearer_methods_supported: ["header"],
    });
  });
  it("points the challenge at the metadata document", () => {
    expect(challenge(cfg)).toBe(
      'Bearer resource_metadata="https://lexoffice-a.example.com/.well-known/oauth-protected-resource/mcp", scope="lexoffice:acme"',
    );
    expect(challenge(cfg, new AuthError(403, "insufficient_scope"))).toContain('error="insufficient_scope"');
  });
});
