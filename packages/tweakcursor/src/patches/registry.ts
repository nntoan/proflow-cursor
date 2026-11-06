import type { TweakcursorConfig } from "../config.js";
import type { Patch } from "../types.js";

/**
 * Versions every built-in was anchor-verified against. Anchors resolve by
 * SHAPE across the whole bundle rather than by webpack chunk name, so they
 * survive the per-release chunk renumbering that `2026.11.05-86047df`
 * introduced — that release renamed every chunk the registry used to address
 * by name, which crashed apply with ENOENT before any anchor was validated.
 * Both entries here were exercised end-to-end (apply + smoke) on real bundles.
 */
export const VERIFIED_VERSIONS = ["2026.11.05-86047df", "2026.10.22-27dcf5f"] as const;

/** Latest anchor-verified version (used for display/diagnostics). */
export const VERIFIED_VERSION = VERIFIED_VERSIONS[0];

export interface PatchBuildContext {
  /** Installed cursor-agent version being patched. */
  version: string;
  /** Per-patch options from config (patches.<id>.options). */
  options: Record<string, unknown>;
}

export interface RegistryEntry {
  id: string;
  description: string;
  defaultEnabled: boolean;
  build(ctx: PatchBuildContext): Patch;
}

function base(id: string, description: string): Pick<Patch, "id" | "description" | "verifiedVersions"> {
  return { id, description, verifiedVersions: [...VERIFIED_VERSIONS] };
}

/** Skill/plugin scan-list keep policy: Cursor-native dirs + the cross-harness standard. */
export const SCAN_LIST_KEEP = [".cursor", ".agents"];

/** disable-third-party-plugins: force importThirdPartyPlugins false at every gate. */
const disableThirdPartyPlugins: RegistryEntry = {
  id: "disable-third-party-plugins",
  description: "Never import third-party plugins or skills (scan lists keep only .cursor + .agents)",
  defaultEnabled: true,
  build: () => ({
    ...base("disable-third-party-plugins", "Force importThirdPartyPlugins false"),
    files: [
      {
        file: "index.js",
        anchors: [
          // two filter sites: keep-list filter must ALWAYS run
          {
            kind: "string",
            find: ".importThirdPartyPlugins||(",
            replace: ".importThirdPartyPlugins&&!1||(",
          },
          // loader gate: `a=s.importThirdPartyPlugins,` -> `a=!1,`
          {
            kind: "regex",
            find: /([a-zA-Z$_])=[a-zA-Z$_]+\.importThirdPartyPlugins,/,
            replace: "$1=!1,",
          },
          // skill-root policy chokepoint: every skill-root computation (the
          // workspace + home root builders in this bundle, and every chunk
          // importing them — e.g. the slash-command registry loader) flows
          // through this filter, which drops dirs by their own `thirdParty`
          // metadata. Forcing thirdParty exclusion here makes the keep-policy
          // hold no matter which extensibility flag any caller injects (the
          // DI default is ()=>!0, and the obvious gate sites do NOT reach
          // this service). Name-free: the table itself marks .cursor/.agents
          // thirdParty:!1 and every other harness thirdParty:!0, so dirs
          // added by future upstream releases are excluded automatically.
          // The minified identifiers around it (`Ds`, `bi`, ...) change every
          // release, so match the filter SHAPE, not the variable name.
          {
            kind: "regex",
            find: /([a-zA-Z$_][\w$]*)\.filter\(\(e=>!e\.builtin&&\([a-zA-Z$_][\w$]*\|\|!e\.thirdParty\)\)\)/,
            replace: "$1.filter((e=>!e.builtin&&!e.thirdParty))",
          },
        ],
      },
      {
        // User-local skill/plugin scan lists. The same literal exists in the
        // main bundle (tuple form) AND in hash-named webpack chunks (path-string
        // form), so it is found by shape across every .js file — addressing a
        // chunk by name would both miss copies and break on every release.
        // These lists are NOT gated by importThirdPartyPlugins; without this
        // filter, third-party harness skills still surface in the CLI.
        // Policy is a keep-list: .cursor (first-party) + .agents (cross-harness
        // standard) survive; every other root is dropped, whatever its name.
        file: "*.js",
        anchors: [{ kind: "scan-list-filter", keep: SCAN_LIST_KEEP }],
      },
      {
        // Headless wiring: `he=h.enableMarketplacePlugins` -> `he=!1`.
        // Resolved by SHAPE across the bundle: this wiring lives in a
        // hash-named chunk whose number is renumbered every release
        // (3863 in 2026.10.22, 6715 in 2026.11.05, ...), so naming the file
        // is what crashed apply with ENOENT.
        file: "*.js",
        anchors: [
          {
            kind: "regex",
            find: /([a-zA-Z$_]{1,3})=[a-zA-Z$_]+\.enableMarketplacePlugins/,
            replace: "$1=!1",
          },
        ],
      },
    ],
  }),
};

/** disable-third-party-extensibility: force the extensibility gate false at construction. */
const disableThirdPartyExtensibility: RegistryEntry = {
  id: "disable-third-party-extensibility",
  description: "Force thirdPartyExtensibilityEnabled false (skill/rule discovery gates)",
  defaultEnabled: false,
  build: () => ({
    ...base("disable-third-party-extensibility", "Force thirdPartyExtensibilityEnabled false"),
    files: [
      {
        // Chunk names are renumbered every release, so both sites are found by
        // shape. 5622/2478 in 2026.10.22 are 483/7005 in 2026.11.05.
        file: "*.js",
        anchors: [
          { kind: "string", find: "thirdPartyExtensibilityEnabled??!0", replace: "thirdPartyExtensibilityEnabled??!1" },
          {
            kind: "regex",
            find: /getThirdPartyExtensibilityEnabled:([a-zA-Z$_]+)=\(\)=>!0/,
            replace: "getThirdPartyExtensibilityEnabled:$1=()=>!1",
          },
        ],
      },
    ],
  }),
};

/** patched-indicator: display-only marker in --help description. NEVER version sources. */
const patchedIndicator: RegistryEntry = {
  id: "patched-indicator",
  description: "Show [tweakcursor] in the --help program description (display sites only)",
  defaultEnabled: true,
  build: () => ({
    ...base("patched-indicator", "Append [tweakcursor] to the --help description"),
    files: [
      {
        file: "index.js",
        anchors: [
          // The description text is the only display-only, release-stable
          // site. Upstream renamed it "Cursor Agent" -> "Start the Cursor
          // Agent" and the surrounding minified identifiers change every
          // release, so match the text with an optional prefix and append the
          // marker to whatever wording is present. The program NAME literal
          // (`new f.uB,"Cursor Agent")`) is deliberately NOT touched: it
          // feeds the --help usage line. Version/update sources stay pristine.
          {
            kind: "regex",
            find: /\.description\("((?:Start the )?Cursor Agent)"\)/,
            replace: '.description("$1 [tweakcursor]")',
          },
        ],
      },
    ],
  }),
};

export interface DiffPalette {
  light: { add: string; remove: string };
  dark: { add: string; remove: string };
}

/** Stock values — default is a verified no-op until the user picks a palette. */
export const STOCK_PALETTE: DiffPalette = {
  light: { add: "#D0E8C5", remove: "#F7D1BA" },
  dark: { add: "#2b3f2b", remove: "#402626" },
};

function readPalette(options: Record<string, unknown>): DiffPalette {
  const p = options.palette as Partial<DiffPalette> | undefined;
  return {
    light: { ...STOCK_PALETTE.light, ...(p?.light ?? {}) },
    dark: { ...STOCK_PALETTE.dark, ...(p?.dark ?? {}) },
  };
}

/** themes: rewrite the diff-highlight hex tables. Named Ink colors untouched in v1. */
const themes: RegistryEntry = {
  id: "themes",
  description: "Recolor diff highlight tables from config palette (Ink colors: not yet)",
  defaultEnabled: false,
  build: ({ options }) => {
    const palette = readPalette(options);
    return {
      ...base("themes", "Replace diff highlight hex tables"),
      files: [
        {
          file: "index.js",
          anchors: [
            {
              kind: "string",
              find: `{addHex:"${STOCK_PALETTE.light.add}",removeHex:"${STOCK_PALETTE.light.remove}"}`,
              replace: `{addHex:"${palette.light.add}",removeHex:"${palette.light.remove}"}`,
            },
            {
              kind: "string",
              find: `{addHex:"${STOCK_PALETTE.dark.add}",removeHex:"${STOCK_PALETTE.dark.remove}"}`,
              replace: `{addHex:"${palette.dark.add}",removeHex:"${palette.dark.remove}"}`,
            },
          ],
        },
      ],
    };
  },
};

/**
 * update-guard: warn at startup that the install is patched. The real guard is the
 * official cli-config keys (disableAutoUpdate / channel: static) written by apply;
 * this patch only prints. Condition truthiness is preserved via a comma expression.
 */
const updateGuard: RegistryEntry = {
  id: "update-guard",
  description: "Startup warning that patches are applied (guard itself: cli-config keys)",
  defaultEnabled: true,
  build: ({ version }) => {
    const msg =
      `[tweakcursor] this cursor-agent ${version} is patched. ` +
      `A self-update would silently drop patches; auto-update is disabled in ~/.cursor/cli-config.json.`;
    return {
      ...base("update-guard", "Print patched-install warning at startup"),
      files: [
        {
          // Resolved by shape: the update kickoff lives in a hash-named chunk
          // (8008 in 2026.10.22, 1706 in 2026.11.05, ...).
          file: "*.js",
          anchors: [
            {
              kind: "regex",
              find: /([a-zA-Z$_]{1,3})\.disableAutoUpdate\|\|"static"===([a-zA-Z$_]{1,3})\.channel\|\|setTimeout/,
              replace: `(console.error(${JSON.stringify(msg)}),$1.disableAutoUpdate)||"static"===$2.channel||setTimeout`,
            },
          ],
        },
      ],
    };
  },
};

export const REGISTRY: RegistryEntry[] = [
  disableThirdPartyPlugins,
  disableThirdPartyExtensibility,
  patchedIndicator,
  themes,
  updateGuard,
];

export function getEntry(id: string): RegistryEntry | undefined {
  return REGISTRY.find((e) => e.id === id);
}

/** Effective enabled state: explicit config wins, else the registry default. */
export function isPatchEnabled(
  cfg: Pick<TweakcursorConfig, "patches">,
  entry: RegistryEntry,
): boolean {
  return cfg.patches[entry.id]?.enabled ?? entry.defaultEnabled;
}

/** Single source of truth for "which patches are on" (menu count, toggles, apply). */
export function enabledPatches(cfg: Pick<TweakcursorConfig, "patches">): RegistryEntry[] {
  return REGISTRY.filter((e) => isPatchEnabled(cfg, e));
}
