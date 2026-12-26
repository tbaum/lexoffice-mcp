import { cp, mkdir, readFile, readdir, rename, rm, symlink } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

const BUNDLE_DIR = "dist/bundle";

async function sameContent(dirA, dirB) {
  const [namesA, namesB] = await Promise.all([readdir(dirA), readdir(dirB)]);
  if (namesA.sort().join() !== namesB.sort().join()) return false;
  const equal = await Promise.all(
    namesA.map(async (name) => (await readFile(join(dirA, name))).equals(await readFile(join(dirB, name)))),
  );
  return equal.every(Boolean);
}

async function installOnce(target) {
  await mkdir(dirname(target), { recursive: true });
  try {
    await mkdir(target);
  } catch (e) {
    if (e.code !== "EEXIST") throw e;
    if (await sameContent(BUNDLE_DIR, target)) return "already installed";
    throw new Error(`${target} exists with different content — raise the version or remove it first`);
  }
  await cp(BUNDLE_DIR, target, { recursive: true });
  return "installed";
}

async function pointCurrentTo(version, root) {
  const next = join(root, `.current-${process.pid}`);
  await rm(next, { force: true });
  await symlink(version, next);
  await rename(next, join(root, "current"));
}

const { version } = JSON.parse(await readFile("package.json", "utf8"));
const root = join(homedir(), ".local/share/lexoffice-mcp");
const target = join(root, version);
try {
  const outcome = await installOnce(target);
  await pointCurrentTo(version, root);
  console.log(`${outcome}: ${join(target, "server.mjs")}\ncurrent -> ${version}`);
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
}
