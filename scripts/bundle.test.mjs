import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cp, mkdtemp, readFile, readdir, readlink, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";

let dir;

before(async () => {
  dir = await mkdtemp(join(tmpdir(), "lexoffice-bundle-"));
  await cp("dist/bundle", dir, { recursive: true });
});
after(() => rm(dir, { recursive: true, force: true }));

function run(args, { cwd = dir, input = [], until = () => false } = {}) {
  const child = spawn(process.execPath, args, { cwd, env: { HOME: dir } });
  const timeout = setTimeout(() => child.kill(), 15_000);
  let stdout = "";
  let stderr = "";
  child.stderr.on("data", (d) => (stderr += d));
  child.stdout.on("data", (d) => {
    stdout += d;
    if (until(stdout)) child.kill();
  });
  child.stdin.on("error", () => {});
  for (const msg of input) child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n");
  return new Promise((done) =>
    child.on("close", (code) => {
      clearTimeout(timeout);
      done({ code, stdout, stderr });
    }),
  );
}

async function serveCompany(companyLine, reportedName) {
  await writeFile(join(dir, "acme-config"), `MANDANT=acme\n${companyLine}\nLEXOFFICE_API_KEY=dummy\n`);
  const profile = JSON.stringify({ organizationId: "o-1", companyName: reportedName });
  await writeFile(
    join(dir, "fake-api.mjs"),
    `globalThis.fetch = async () => new Response(${JSON.stringify(profile)}, { headers: { "content-type": "application/json" } });`,
  );
  return run(["--env-file=acme-config", "--import=./fake-api.mjs", "server.mjs"], {
    input: [
      { id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "0" } } },
      { method: "notifications/initialized" },
      { id: 2, method: "tools/list" },
    ],
    until: (out) => out.split("\n").slice(0, -1).some((line) => JSON.parse(line).id === 2),
  });
}

function replyTo(stdout, id) {
  return stdout.split("\n").filter(Boolean).map((l) => JSON.parse(l)).find((r) => r.id === id);
}

async function packageVersion() {
  return JSON.parse(await readFile("package.json", "utf8")).version;
}

test("fails cleanly without configuration", async () => {
  const { code, stdout, stderr } = await run(["server.mjs"]);
  assert.equal(code, 1);
  assert.equal(stdout, "");
  assert.match(stderr, /MANDANT is missing; EXPECTED_COMPANY_NAME is missing; LEXOFFICE_API_KEY is missing/);
});

for (const [title, line, name] of [
  ["spaces and umlauts", "EXPECTED_COMPANY_NAME=Müller & Söhne GmbH", "Müller & Söhne GmbH"],
  ["a quoted #", 'EXPECTED_COMPANY_NAME="Halle #7 GmbH"', "Halle #7 GmbH"],
  ["double quotes inside single quotes", `EXPECTED_COMPANY_NAME='Gasthof "Krone" GmbH'`, 'Gasthof "Krone" GmbH'],
]) {
  test(`serves the tools without node_modules, company name with ${title}`, async () => {
    const { stdout, stderr } = await serveCompany(line, name);
    const tools = replyTo(stdout, 2)?.result.tools.map((t) => t.name);
    assert.ok(tools?.includes("lexoffice_acme_get_profile"), stderr);
    assert.ok(tools.includes("lexoffice_acme_commit"));
  });
}

test("reports the version from package.json", async () => {
  const { stdout, stderr } = await serveCompany("EXPECTED_COMPANY_NAME=Acme GmbH", "Acme GmbH");
  assert.equal(replyTo(stdout, 1)?.result.serverInfo.version, await packageVersion(), stderr);
});

test("refuses to start for another company", async () => {
  const { code, stderr } = await serveCompany("EXPECTED_COMPANY_NAME=Acme GmbH", "Other GmbH");
  assert.equal(code, 1);
  assert.match(stderr, /API key belongs to \\"Other GmbH\\", expected \\"Acme GmbH\\"/);
});

test("ships the licenses of every bundled package", async () => {
  assert.deepEqual((await readdir("dist/bundle")).sort(), ["LICENSE", "NOTICE", "THIRD-PARTY-LICENSES", "server.mjs"]);
  const licenses = await readFile("dist/bundle/THIRD-PARTY-LICENSES", "utf8");
  for (const name of ["@modelcontextprotocol/server", "@modelcontextprotocol/core", "zod"]) assert.match(licenses, new RegExp(`^${name} \\d`, "m"));
});

test("installs once per version, points current to it and never overwrites a different build", async () => {
  const version = await packageVersion();
  const root = join(dir, ".local/share/lexoffice-mcp");
  const installed = join(root, version, "server.mjs");
  const current = join(root, "current");
  const install = () => run([resolve("scripts/install-local.mjs")], { cwd: process.cwd() });

  assert.match((await install()).stdout, /^installed: /);
  assert.equal(await readlink(current), version);
  assert.match((await run([join(current, "server.mjs")])).stderr, /MANDANT is missing/);
  await rm(current);
  await symlink("0.0.1", current);
  assert.match((await install()).stdout, /^already installed: /);
  assert.equal(await readlink(current), version);
  await rm(current);
  await symlink("0.0.1", current);
  await writeFile(installed, "other build");
  const refused = await install();
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /exists with different content/);
  assert.equal(await readFile(installed, "utf8"), "other build");
  assert.equal(await readlink(current), "0.0.1");
});
