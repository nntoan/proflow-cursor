import { afterEach, describe, expect, it } from "vitest";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { applyPatches } from "../../src/engine/patcher.js";
import { REGISTRY, VERIFIED_VERSION, VERIFIED_VERSIONS } from "../../src/patches/registry.js";
import { cleanup, copyFixtureInstall, tmpDir } from "../engine/helpers.js";

const dirs: string[] = [];
function mkInst() {
  const d = tmpDir("tweakcursor-reg-");
  dirs.push(d);
  return copyFixtureInstall(d);
}
afterEach(() => {
  while (dirs.length) cleanup(dirs.pop() as string);
});

function build(id: string, version = "2099.01.01-test", options: Record<string, unknown> = {}) {
  const entry = REGISTRY.find((e) => e.id === id);
  if (!entry) throw new Error(`registry missing ${id}`);
  return entry.build({ version, options });
}

function applyOne(id: string, inst: { path: string; version: string; active: boolean }) {
  const patch = build(id, inst.version);
  const [report] = applyPatches(inst, [patch]);
  if (!report) throw new Error("no report");
  return report;
}

describe("registry contract", () => {
  it("has 5 built-ins, all verified against every verified version", () => {
    expect(REGISTRY.map((e) => e.id)).toEqual([
      "disable-third-party-plugins",
      "disable-third-party-extensibility",
      "patched-indicator",
      "themes",
      "update-guard",
    ]);
    for (const e of REGISTRY) {
      const built = e.build({ version: VERIFIED_VERSION, options: {} });
      for (const v of VERIFIED_VERSIONS) expect(built.verifiedVersions).toContain(v);
    }
  });

  it("no built-in addresses a webpack chunk or entry file by hardcoded name", () => {
    for (const e of REGISTRY) {
      for (const f of e.build({ version: VERIFIED_VERSION, options: {} }).files) {
        expect(f.file).toBe("*.js");
      }
    }
  });
});

describe("disable-third-party-plugins", () => {
  it("rewrites all gate sites on the fixture", () => {
    const inst = mkInst();
    const report = applyOne("disable-third-party-plugins", inst);
    expect(report.status).toBe("applied");
    const index = readFileSync(path.join(inst.path, "index.js"), "utf8");
    expect(index).toContain(".importThirdPartyPlugins&&!1||(");
    expect(index).toContain("a=!1,");
    expect(index).not.toContain("a=s.importThirdPartyPlugins,");
    // chokepoint: skill-root computation always excludes thirdParty entries
    expect(index).toContain("Ds.filter((e=>!e.builtin&&!e.thirdParty))");
    const headless = readFileSync(path.join(inst.path, "3863.index.js"), "utf8");
    expect(headless).toContain("he=!1");
  });

  it("finds the headless wiring after upstream RENUMBERS the chunk", () => {
    // Regression for the apply-crash-missing-chunk bug: the headless plugin
    // wiring used to be addressed as "3863.index.js", so every release that
    // renumbered its chunk failed the patch (and, worse, crashed the backup
    // step with ENOENT). Renaming the chunk must change nothing.
    const inst = mkInst();
    renameSync(
      path.join(inst.path, "3863.index.js"),
      path.join(inst.path, "6715.index.js"),
    );
    const report = applyOne("disable-third-party-plugins", inst);
    expect(report.status).toBe("applied");
    expect(readFileSync(path.join(inst.path, "6715.index.js"), "utf8")).toContain("he=!1");
  });

  it("filters EVERY scan-list literal to the keep policy, in every bundle file", () => {
    const inst = mkInst();
    const report = applyOne("disable-third-party-plugins", inst);
    expect(report.status).toBe("applied");

    // tuple form (main bundle) and path-string form (webpack chunk): the same
    // policy must hold in both serializations — 0.1.3 proved that patching
    // only one copy changes nothing the user can see.
    const index = readFileSync(path.join(inst.path, "index.js"), "utf8");
    const chunk = readFileSync(path.join(inst.path, "8008.index.js"), "utf8");

    // policy assertion is name-free: whatever roots existed before, only
    // .cursor and .agents entries may remain, in their original relative order
    expect(index).toContain(
      'SCAN=[[".cursor","skills"],[".cursor","skills-cursor"],[".agents","skills"],[".cursor","plugins"]]',
    );
    expect(chunk).toContain('SKILL_PATHS=[".cursor/skills/",".cursor/plugins/",".agents/skills/"]');

    // property check: no scan-list entry outside the keep set survives anywhere
    const tupleRoots = [...index.matchAll(/\["(\.[^"]+)","[^"]*"\]/g)].map((m) => m[1]);
    const pathRoots = [...chunk.matchAll(/"(\.[^"/]+)\/[^"]*"/g)].map((m) => m[1]);
    expect(new Set([...tupleRoots, ...pathRoots])).toEqual(new Set([".cursor", ".agents"]));
  });

  it("handles 2026.12+ pre-filtered chokepoint, worker bundle duplication, and minifier variants", () => {
    const inst = mkInst();
    const indexPath = path.join(inst.path, "index.js");
    writeFileSync(
      indexPath,
      readFileSync(indexPath, "utf8")
        .replace(
          "var a=s.importThirdPartyPlugins,o=s.loadUserLocalPlugins??!0",
          "var opt0=s.importThirdPartyPlugins;var o=s.loadUserLocalPlugins??!0",
        )
        .replace(
          "function loadPlugins(){var opt0=s.importThirdPartyPlugins;var o=s.loadUserLocalPlugins??!0,c=s.loadCursorFirstParty??!0;if(!a",
          "function loadPlugins(){var opt0=s.importThirdPartyPlugins;var o=s.loadUserLocalPlugins??!0,c=s.loadCursorFirstParty??!0;if(!opt0",
        )
        .replace(
          "function Ys(t){return Ds.filter((e=>!e.builtin&&(t||!e.thirdParty)))}",
          "var Xe=Ds.filter((t=>!t.builtin));function Ys(t){return Xe.filter((e=>t||!e.thirdParty))}var FIRST_PARTY_GLOBS=Xe.filter((t=>!t.thirdParty));var THIRD_PARTY_GLOBS=Xe.filter((t=>t.thirdParty));",
        ),
    );
    const workerPath = path.join(inst.path, "connect-pool-worker.js");
    writeFileSync(
      workerPath,
      '"use strict";\n' +
        'var r$=[{configDir:".cursor",thirdParty:!1},{configDir:".otherharness",thirdParty:!0}];\n' +
        "function id(x){return x}\n" +
        "function workerRoots(e){return id(r$.filter(t=>e||!t.thirdParty))}\n" +
        "function workerRootsAlt(flag){return r$.filter((item)=>!item.thirdParty||flag)}\n" +
        "var wsvc={getSettings:function(){return{importThirdPartyPlugins:!0}}};\n" +
        'function workerSkills(n){wsvc.getSettings().importThirdPartyPlugins||(n=n.filter((function(x){return"third-party"!==x})));return n}\n' +
        "module.exports={workerRoots,workerRootsAlt,workerSkills};\n",
    );

    const report = applyOne("disable-third-party-plugins", inst);
    expect(report.status).toBe("applied");

    const patchedIndex = readFileSync(indexPath, "utf8");
    expect(patchedIndex).toContain("opt0=!1;");
    expect(patchedIndex).toContain("Xe.filter((e=>!e.thirdParty))");
    expect(patchedIndex).toContain("THIRD_PARTY_GLOBS=Xe.filter((t=>t.thirdParty))");

    const patchedWorker = readFileSync(workerPath, "utf8");
    expect(patchedWorker).toContain("id(r$.filter((t=>!t.thirdParty)))");
    expect(patchedWorker).toContain("r$.filter((item=>!item.thirdParty))");
    expect(patchedWorker).toContain(".importThirdPartyPlugins&&!1||(");
  });
});

describe("disable-third-party-extensibility", () => {
  it("forces the gate false at both construction sites", () => {
    const inst = mkInst();
    const report = applyOne("disable-third-party-extensibility", inst);
    expect(report.status).toBe("applied");
    expect(readFileSync(path.join(inst.path, "5622.index.js"), "utf8")).toContain(
      "thirdPartyExtensibilityEnabled??!1",
    );
    expect(readFileSync(path.join(inst.path, "2478.index.js"), "utf8")).toContain(
      "getThirdPartyExtensibilityEnabled:j=()=>!1",
    );
  });

  it("survives chunk renumbering (both sites, different names)", () => {
    const inst = mkInst();
    renameSync(path.join(inst.path, "5622.index.js"), path.join(inst.path, "483.index.js"));
    renameSync(path.join(inst.path, "2478.index.js"), path.join(inst.path, "7005.index.js"));
    const report = applyOne("disable-third-party-extensibility", inst);
    expect(report.status).toBe("applied");
    expect(readFileSync(path.join(inst.path, "483.index.js"), "utf8")).toContain(
      "thirdPartyExtensibilityEnabled??!1",
    );
    expect(readFileSync(path.join(inst.path, "7005.index.js"), "utf8")).toContain(
      "getThirdPartyExtensibilityEnabled:j=()=>!1",
    );
  });
});

describe("patched-indicator", () => {
  it("marks only the --help description; version source untouched", () => {
    const inst = mkInst();
    const report = applyOne("patched-indicator", inst);
    expect(report.status).toBe("applied");
    const index = readFileSync(path.join(inst.path, "index.js"), "utf8");
    expect(index).toContain('.description("Cursor Agent [tweakcursor]")');
    // version() must stay clean — the updater parses it
    expect(index).toContain('function version(){return"2099.01.01-test"}');
  });

  it("marks the renamed upstream description too", () => {
    // 2026.11.05 renamed the description to "Start the Cursor Agent" and
    // dropped the old `.description("Cursor Agent")` site entirely.
    const inst = mkInst();
    const indexPath = path.join(inst.path, "index.js");
    writeFileSync(
      indexPath,
      readFileSync(indexPath, "utf8").replace(
        '.description("Cursor Agent")',
        '.description("Start the Cursor Agent")',
      ),
    );
    const report = applyOne("patched-indicator", inst);
    expect(report.status).toBe("applied");
    expect(readFileSync(indexPath, "utf8")).toContain(
      '.description("Start the Cursor Agent [tweakcursor]")',
    );
  });
});

describe("themes", () => {
  it("stock palette is a no-op; custom palette rewrites both tables", () => {
    const inst = mkInst();
    const patch = build("themes", inst.version, {
      palette: { light: { add: "#111111", remove: "#222222" }, dark: { add: "#333333", remove: "#444444" } },
    });
    const [report] = applyPatches(inst, [patch]);
    expect(report?.status).toBe("applied");
    const index = readFileSync(path.join(inst.path, "index.js"), "utf8");
    expect(index).toContain('{addHex:"#111111",removeHex:"#222222"}');
    expect(index).toContain('{addHex:"#333333",removeHex:"#444444"}');
  });
});

describe("update-guard", () => {
  it("injects a startup warning preserving condition truthiness", () => {
    const inst = mkInst();
    const report = applyOne("update-guard", inst);
    expect(report.status).toBe("applied");
    const kickoff = readFileSync(path.join(inst.path, "8008.index.js"), "utf8");
    expect(kickoff).toContain("console.error(");
    expect(kickoff).toContain(inst.version);
    expect(kickoff).toContain('r.disableAutoUpdate)||"static"===er.channel');
  });

  it("handles 2026.12+ negated if-block, non-Yoda comparison, and reversed clause order", () => {
    for (const [name, snippet] of [
      [
        "2026.12 negated block",
        'function kickoff(r,nr,cb){if(!r.disableAutoUpdate&&"static"!==nr.channel){const kind="cli";cb(kind)}}',
      ],
      [
        "non-Yoda comparison without setTimeout",
        'function kickoff(opts0,cfg0,cb){if(!opts0.disableAutoUpdate&&cfg0.channel!=="static"){cb("cli")}}',
      ],
      [
        "channel-first negated conjunction",
        'function kickoff(r,nr,cb){if("static"!==nr.channel&&!r.disableAutoUpdate){cb("cli")}}',
      ],
      [
        "channel-first folded disjunction",
        'function kickoff(r,er,cb){"static"===er.channel||r.disableAutoUpdate||cb("cli")}',
      ],
    ] as const) {
      const inst = mkInst();
      const chunkPath = path.join(inst.path, "8008.index.js");
      writeFileSync(chunkPath, `"use strict";\n${snippet}\nmodule.exports={kickoff};\n`);
      const report = applyOne("update-guard", inst);
      expect(report.status, name).toBe("applied");

      const patched = readFileSync(chunkPath, "utf8");
      const errs: string[] = [];
      const calls: string[] = [];
      const mod = { exports: {} as { kickoff?: (r: { disableAutoUpdate?: boolean }, c: { channel?: string }, cb: (k: string) => void) => void } };
      const fn = new Function("module", "exports", "console", patched);
      fn(mod, mod.exports, { error: (m: string) => errs.push(m) });

      mod.exports.kickoff?.({ disableAutoUpdate: true }, { channel: "stable" }, (k) => calls.push(k));
      expect(calls, `${name} when disabled`).toEqual([]);
      expect(errs.length, `${name} warning logged`).toBeGreaterThan(0);

      mod.exports.kickoff?.({ disableAutoUpdate: false }, { channel: "static" }, (k) => calls.push(k));
      expect(calls, `${name} when static`).toEqual([]);

      mod.exports.kickoff?.({ disableAutoUpdate: false }, { channel: "stable" }, (k) => calls.push(k));
      expect(calls, `${name} when active`).toEqual(["cli"]);
    }
  });
});

describe("broken anchors fail atomically (wrong-version simulation)", () => {
  it("FAILED + file untouched when the anchor drifted", () => {
    const inst = mkInst();
    // simulate a bundle update that renamed the description
    const indexPath = path.join(inst.path, "index.js");
    writeFileSync(
      indexPath,
      readFileSync(indexPath, "utf8").replace('.description("Cursor Agent")', '.description("Cursor CLI")'),
    );
    const before = readFileSync(indexPath, "utf8");
    const report = applyOne("patched-indicator", inst);
    expect(report.status).toBe("failed");
    expect(readFileSync(indexPath, "utf8")).toBe(before);
  });

  it("plugins patch fails if the headless chunk drifted, leaving index.js pristine", () => {
    const inst = mkInst();
    const headlessPath = path.join(inst.path, "3863.index.js");
    writeFileSync(
      headlessPath,
      readFileSync(headlessPath, "utf8").replace("he=h.enableMarketplacePlugins", "zz=h.enableMarketplacePluginsX"),
    );
    const indexBefore = readFileSync(path.join(inst.path, "index.js"), "utf8");
    const report = applyOne("disable-third-party-plugins", inst);
    expect(report.status).toBe("failed");
    // atomic: index.js anchors matched but the patch as a whole failed => untouched
    expect(readFileSync(path.join(inst.path, "index.js"), "utf8")).toBe(indexBefore);
  });

  it("wildcard anchor missing in EVERY file fails loudly (upstream restructure)", () => {
    // The headless wiring no longer matches anywhere: the shape-resolved
    // anchor must fail the patch rather than silently succeed without it.
    const inst = mkInst();
    const headlessPath = path.join(inst.path, "3863.index.js");
    writeFileSync(
      headlessPath,
      readFileSync(headlessPath, "utf8").replace(
        "he=h.enableMarketplacePlugins",
        "he=h.somethingElse",
      ),
    );
    const report = applyOne("disable-third-party-plugins", inst);
    expect(report.status).toBe("failed");
    expect(report.failures[0]?.file).toBe("*.js");
    expect(report.failures[0]?.reason).toMatch(/no match for regex anchor/);
  });
});
