export type Mandant = string;

export interface Config {
  mandant: Mandant;
  expectedCompanyName: string;
  apiKey: string;
  debug: boolean;
}

export class ConfigError extends Error {
  constructor(problems: string[]) {
    super(`Invalid configuration: ${problems.join("; ")}`);
    this.name = "ConfigError";
  }
}

const REQUIRED = ["MANDANT", "EXPECTED_COMPANY_NAME", "LEXOFFICE_API_KEY"] as const;
const MANDANT_PATTERN = /^[a-z][a-z0-9_]{0,23}$/;

/** Read and validate the environment. Error messages name variables, never values. */
export function loadConfig(env: Record<string, string | undefined>): Config {
  const problems: string[] = [];
  for (const name of REQUIRED) if (!env[name]?.trim()) problems.push(`${name} is missing`);

  const mandant = env.MANDANT?.trim();
  if (mandant && !MANDANT_PATTERN.test(mandant))
    problems.push("MANDANT must be 1-24 characters a-z, 0-9 or _, starting with a letter");

  if (problems.length) throw new ConfigError(problems);
  return {
    mandant: mandant!,
    expectedCompanyName: env.EXPECTED_COMPANY_NAME!.trim(),
    apiKey: env.LEXOFFICE_API_KEY!.trim(),
    debug: env.DEBUG === "true",
  };
}
