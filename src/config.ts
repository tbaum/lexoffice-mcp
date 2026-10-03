export type Mandant = "acme" | "beta";
export const MANDANTEN: readonly Mandant[] = ["acme", "beta"];

export interface Config {
  mandant: Mandant;
  expectedCompanyName: string;
  apiKey: string;
  resourceUrl: string;
  issuer: string;
  jwksUrl: string;
  requiredScope: string;
  port: number;
  debug: boolean;
}

export class ConfigError extends Error {
  constructor(problems: string[]) {
    super(`Invalid configuration: ${problems.join("; ")}`);
    this.name = "ConfigError";
  }
}

const REQUIRED = [
  "MANDANT",
  "EXPECTED_COMPANY_NAME",
  "LEXOFFICE_API_KEY",
  "RESOURCE_URL",
  "OAUTH_ISSUER",
  "OAUTH_JWKS_URL",
  "OAUTH_REQUIRED_SCOPE",
] as const;

/** Read and validate the environment. Error messages name variables, never values. */
export function loadConfig(env: Record<string, string | undefined>): Config {
  const problems: string[] = [];
  for (const name of REQUIRED) if (!env[name]?.trim()) problems.push(`${name} is missing`);

  const mandant = env.MANDANT?.trim();
  if (mandant && !MANDANTEN.includes(mandant as Mandant)) problems.push(`MANDANT must be one of ${MANDANTEN.join(", ")}`);

  const resourceUrl = env.RESOURCE_URL?.trim();
  if (resourceUrl && (!resourceUrl.startsWith("https://") || resourceUrl.endsWith("/")))
    problems.push("RESOURCE_URL must start with https:// and must not end with /");

  for (const name of ["OAUTH_ISSUER", "OAUTH_JWKS_URL"] as const) {
    const v = env[name]?.trim();
    if (v && !v.startsWith("https://")) problems.push(`${name} must start with https://`);
  }

  const port = Number(env.PORT ?? "8080");
  if (!Number.isInteger(port) || port < 1 || port > 65535) problems.push("PORT must be a valid port");

  if (problems.length) throw new ConfigError(problems);
  return {
    mandant: mandant as Mandant,
    expectedCompanyName: env.EXPECTED_COMPANY_NAME!.trim(),
    apiKey: env.LEXOFFICE_API_KEY!.trim(),
    resourceUrl: resourceUrl!,
    issuer: env.OAUTH_ISSUER!.trim(),
    jwksUrl: env.OAUTH_JWKS_URL!.trim(),
    requiredScope: env.OAUTH_REQUIRED_SCOPE!.trim(),
    port,
    debug: env.DEBUG === "true",
  };
}
