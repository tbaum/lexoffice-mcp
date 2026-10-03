import { createRemoteJWKSet, errors, jwtVerify, type JWTVerifyGetKey } from "jose";
import type { Config } from "./config.js";

export class AuthError extends Error {
  constructor(
    readonly status: 401 | 403,
    readonly code: "invalid_token" | "insufficient_scope",
    message?: string,
  ) {
    super(message ?? code);
    this.name = "AuthError";
  }
}

/** RFC 9728 metadata URL for a resource with a path: /.well-known/oauth-protected-resource + path. */
export function metadataUrl(cfg: Config): string {
  const u = new URL(cfg.resourceUrl);
  return `${u.origin}/.well-known/oauth-protected-resource${u.pathname}`;
}

export function protectedResourceMetadata(cfg: Config) {
  return {
    resource: cfg.resourceUrl,
    authorization_servers: [cfg.issuer],
    scopes_supported: [cfg.requiredScope],
    bearer_methods_supported: ["header"],
  };
}

/** WWW-Authenticate value for 401/403 responses. */
export function challenge(cfg: Config, err?: AuthError): string {
  let v = `Bearer resource_metadata="${metadataUrl(cfg)}", scope="${cfg.requiredScope}"`;
  if (err?.code === "insufficient_scope") v += ', error="insufficient_scope"';
  return v;
}

/**
 * Verify a bearer access token: signature via JWKS, issuer, audience = this connector's
 * resource URL (so a token for the other Mandant is useless here), expiry, and the Mandant scope.
 */
export function createVerifier(cfg: Config, jwks: JWTVerifyGetKey = createRemoteJWKSet(new URL(cfg.jwksUrl))) {
  return async (authHeader: string | undefined): Promise<{ sub: string; scopes: string[] }> => {
    const m = authHeader?.match(/^Bearer ([A-Za-z0-9._~+/-]+=*)$/);
    if (!m) throw new AuthError(401, "invalid_token", "missing bearer token");
    let payload;
    try {
      ({ payload } = await jwtVerify(m[1]!, jwks, {
        issuer: cfg.issuer,
        audience: cfg.resourceUrl,
        algorithms: ["RS256"],
        // beta-auth's ForwardAuth /verify also mints RS256 tokens (any aud, no typ);
        // only typ at+jwt + the Mandant scope mark an MCP access token.
        typ: "at+jwt",
      }));
    } catch (e) {
      if (e instanceof errors.JOSEError) throw new AuthError(401, "invalid_token", e.code);
      throw e;
    }
    const raw = payload.scope ?? payload.scp;
    const scopes = Array.isArray(raw) ? raw.map(String) : typeof raw === "string" ? raw.split(" ").filter(Boolean) : [];
    if (!scopes.includes(cfg.requiredScope)) throw new AuthError(403, "insufficient_scope");
    return { sub: String(payload.sub ?? ""), scopes };
  };
}
