import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { expect, it } from "vitest";

const TESTS = join(import.meta.dirname, "../plugins/lexoffice-cc-import/skills/lexoffice-cc-import/tests");

it("cc-import script passes its Python tests", () => {
  const r = spawnSync("python3", ["-I", "-m", "unittest", "discover", "-s", TESTS], { encoding: "utf8" });
  expect(r.stderr).toMatch(/OK\s*$/);
  expect(r.status).toBe(0);
});
