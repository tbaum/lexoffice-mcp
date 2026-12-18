import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const HOOK = join(import.meta.dirname, "../plugins/lexoffice/hooks/mandant-pin.sh");

function run(tool: string, session = "s1", home = mkdtempSync(join(tmpdir(), "pin-"))) {
  const r = spawnSync("bash", [HOOK], { input: JSON.stringify({ tool_name: tool, session_id: session }), env: { ...process.env, HOME: home } });
  const out = r.stdout.toString().trim();
  return { home, decision: out ? JSON.parse(out).hookSpecificOutput.permissionDecision : "pass" };
}

describe("mandant-pin hook", () => {
  it("lets the first read through and pins its Mandant", () => {
    const { home } = run("mcp__lexoffice-acme__lexoffice_acme_get_profile");
    expect(run("mcp__lexoffice-acme__lexoffice_acme_list_contacts", "s1", home).decision).toBe("pass");
  });

  it("denies another Mandant in the same session", () => {
    const { home } = run("mcp__lexoffice-acme__lexoffice_acme_get_profile");
    expect(run("mcp__lexoffice-beta__lexoffice_beta_get_profile", "s1", home).decision).toBe("deny");
  });

  it("allows another Mandant in a new session", () => {
    const { home } = run("mcp__lexoffice-acme__lexoffice_acme_get_profile");
    expect(run("mcp__lexoffice-beta__lexoffice_beta_get_profile", "s2", home).decision).toBe("pass");
  });

  it("reads the Mandant from the tool name, whatever the server is called", () => {
    const { home } = run("mcp__c0147655-f084__lexoffice_acme_get_profile");
    expect(run("mcp__mein-server__lexoffice_beta_get_profile", "s1", home).decision).toBe("deny");
  });

  it("lets a commit of the pinned Mandant through to the server's own confirmation", () => {
    const { home } = run("mcp__lexoffice-acme__lexoffice_acme_prepare_create_contact");
    expect(run("mcp__lexoffice-acme__lexoffice_acme_commit", "s1", home).decision).toBe("pass");
  });

  it("denies a commit for another Mandant", () => {
    const { home } = run("mcp__lexoffice-acme__lexoffice_acme_get_profile");
    expect(run("mcp__lexoffice-beta__lexoffice_beta_commit", "s1", home).decision).toBe("deny");
  });

  it("ignores tools that are not lexoffice tools", () => {
    expect(run("mcp__other__get_profile").decision).toBe("pass");
  });

  it("fails closed on a malformed session id", () => {
    expect(run("mcp__lexoffice-acme__lexoffice_acme_get_profile", "../x").decision).toBe("deny");
  });
});
