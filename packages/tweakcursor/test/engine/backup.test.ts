import { afterEach, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createBackup, hasBackup, readManifest, restoreBackup } from "../../src/engine/backup.js";
import { cleanup, copyFixtureInstall, tmpDir } from "./helpers.js";

const dirs: string[] = [];
function mk(): string {
  const d = tmpDir("tweakcursor-bak-");
  dirs.push(d);
  return d;
}
afterEach(() => {
  while (dirs.length) cleanup(dirs.pop() as string);
});

function sha(p: string): string {
  return createHash("sha256").update(readFileSync(p)).digest("hex");
}

const FILES = ["index.js", "8008.index.js", "2478.index.js", "5622.index.js"];

describe("backup/restore", () => {
  it("roundtrip restores sha256-identical content", () => {
    const inst = copyFixtureInstall(mk());
    const before = new Map(FILES.map((f) => [f, sha(path.join(inst.path, f))]));
    const backed = createBackup(inst, FILES);
    expect(backed.sort()).toEqual([...FILES].sort());
    expect(hasBackup(inst)).toBe(true);
    for (const f of FILES) writeFileSync(path.join(inst.path, f), "corrupted();\n");
    const restored = restoreBackup(inst);
    expect(restored.sort()).toEqual([...FILES].sort());
    for (const f of FILES) expect(sha(path.join(inst.path, f))).toBe(before.get(f));
  });

  it("keeps pristine backup on second create without force", () => {
    const inst = copyFixtureInstall(mk());
    createBackup(inst, FILES);
    writeFileSync(path.join(inst.path, "index.js"), "later();\n");
    expect(createBackup(inst, FILES)).toEqual([]);
    restoreBackup(inst);
    expect(readFileSync(path.join(inst.path, "index.js"), "utf8")).not.toBe("later();\n");
  });

  it("force re-backs up", () => {
    const inst = copyFixtureInstall(mk());
    createBackup(inst, FILES);
    writeFileSync(path.join(inst.path, "index.js"), "v2();\n");
    expect(createBackup(inst, FILES, { force: true }).sort()).toEqual([...FILES].sort());
    restoreBackup(inst);
    expect(readFileSync(path.join(inst.path, "index.js"), "utf8")).toBe("v2();\n");
  });

  it("restore without backup throws", () => {
    const inst = copyFixtureInstall(mk());
    expect(() => restoreBackup(inst)).toThrow(/No backup found/);
  });

  it("skips missing files instead of throwing ENOENT", () => {
    // Regression: a patch naming a chunk that does not exist in this release
    // used to abort the whole apply here, before any anchor was validated.
    const inst = copyFixtureInstall(mk());
    const backed = createBackup(inst, ["index.js", "3863.index.js", "9999.index.js"]);
    expect(backed.sort()).toEqual(["3863.index.js", "index.js"]);
    expect(hasBackup(inst)).toBe(true);
  });

  it("never leaves a manifest-less backup directory", () => {
    // The crashed run left 89 copies with no manifest: a directory that looks
    // like a backup but restores nothing.
    const inst = copyFixtureInstall(mk());
    createBackup(inst, ["index.js"]);
    const manifest = readManifest(inst);
    expect(manifest).not.toBeNull();
    expect(Object.keys(manifest?.files ?? {})).toEqual(["index.js"]);
    // no staging leftovers either
    const leftovers = readdirSync(inst.path).filter((f) => f.includes(".tmp-"));
    expect(leftovers).toEqual([]);
  });

  it("leaves no backup when the snapshot itself fails", () => {
    const inst = copyFixtureInstall(mk());
    // a directory named like a payload file makes copyFileSync fail mid-way
    mkdirSync(path.join(inst.path, "oops.index.js"));
    expect(() => createBackup(inst, ["index.js", "oops.index.js"])).toThrow();
    expect(hasBackup(inst)).toBe(false);
    const leftovers = readdirSync(inst.path).filter((f) => f.includes("tweakcursor-backup"));
    expect(leftovers).toEqual([]);
  });

  it("restore roundtrip stays byte-identical after a skip", () => {
    const inst = copyFixtureInstall(mk());
    const before = sha(path.join(inst.path, "index.js"));
    createBackup(inst, ["index.js", "does-not-exist.js"]);
    writeFileSync(path.join(inst.path, "index.js"), "corrupted();\n");
    expect(restoreBackup(inst)).toEqual(["index.js"]);
    expect(sha(path.join(inst.path, "index.js"))).toBe(before);
  });
});
