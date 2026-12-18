import type { Config, Mandant } from "./config.js";
import type { LexwareClient } from "./lexware/client.js";

export interface MandantInfo {
  mandant: Mandant;
  companyName: string;
  organizationId: string;
  /** First line of every tool result, e.g. "Mandant: Acme GmbH (acme)". */
  header: string;
}

export class MandantMismatchError extends Error {
  constructor(actual: string, expected: string) {
    super(`API key belongs to "${actual}", expected "${expected}" — refusing to start`);
    this.name = "MandantMismatchError";
  }
}

/** Startup check: the configured key must belong to the expected company, otherwise the server must not start. */
export async function verifyMandant(client: LexwareClient, cfg: Config): Promise<MandantInfo> {
  const profile = await client.get<{ organizationId: string; companyName: string }>("/v1/profile");
  if (profile.companyName !== cfg.expectedCompanyName) throw new MandantMismatchError(profile.companyName, cfg.expectedCompanyName);
  return {
    mandant: cfg.mandant,
    companyName: profile.companyName,
    organizationId: profile.organizationId,
    header: `Mandant: ${profile.companyName} (${cfg.mandant})`,
  };
}
