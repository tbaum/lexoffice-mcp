import { build } from "esbuild";
import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

const OUT_DIR = "dist/bundle";

function packageDirOf(input) {
  return input.match(/^(?:.*\/)?node_modules\/(?:@[^/]+\/)?[^/]+/)?.[0];
}

async function licenseSection(packageDir) {
  const { name, version, license } = JSON.parse(await readFile(join(packageDir, "package.json"), "utf8"));
  const text = await readFile(join(packageDir, "LICENSE"), "utf8");
  return `${name} ${version} (${license})\n\n${text.trim()}\n`;
}

async function writeThirdPartyLicenses(inputs) {
  const packageDirs = [...new Set(inputs.map(packageDirOf).filter(Boolean))].sort();
  const sections = await Promise.all(packageDirs.map(licenseSection));
  await writeFile(join(OUT_DIR, "THIRD-PARTY-LICENSES"), sections.join(`\n${"-".repeat(72)}\n\n`));
}

await rm(OUT_DIR, { recursive: true, force: true });
await mkdir(OUT_DIR, { recursive: true });
const { metafile } = await build({
  entryPoints: ["src/server.ts"],
  outfile: join(OUT_DIR, "server.mjs"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node24",
  metafile: true,
  logLevel: "warning",
});
await writeThirdPartyLicenses(Object.keys(metafile.inputs));
await copyFile("LICENSE", join(OUT_DIR, "LICENSE"));
await copyFile("NOTICE", join(OUT_DIR, "NOTICE"));
