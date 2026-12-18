import type { TweakcursorConfig } from "../config.js";
import type { Patch } from "../types.js";

/**
 * Versions every built-in was anchor-verified against. Anchors resolve by
 * SHAPE across the whole bundle rather than by webpack chunk name, so they
 * survive the per-release chunk renumbering that `2026.11.05-86047df`
 * introduced — that release renamed every chunk the registry used to address
 * by name, which crashed apply with ENOENT before any anchor was validated.
 * Every version here was exercised end-to-end (apply + smoke) on real bundles.
 */
export const VERIFIED_VERSIONS = [
  "2026.12.14-b001b4d",
  "2026.12.10-bbb5732",
  "2026.11.05-86047df",
  "2026.10.22-27dcf5f",
] as const;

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

const ID = "[a-zA-Z$_][\\w$]*";
const CHAIN = `${ID}(?:\\??\\.${ID})*`;

function thirdPartyDisjunction(backref: string): string {
  const raw = `(?:[a-zA-Z$_][\\w$.?]*\\|\\|!\\${backref}\\.thirdParty|!\\${backref}\\.thirdParty\\|\\|[a-zA-Z$_][\\w$.?]*)`;
  return `(?:\\(${raw}\\)|${raw})`;
}

// Matches both legacy `.filter((e=>!e.builtin&&(t||!e.thirdParty)))` and 2026.12+
// pre-filtered `.filter((<p>=><flag>||!<p>.thirdParty))` (parenthesized or bare arrow,
// any parameter identifier, either `||` operand order). Balanced arrow alternatives
// prevent consuming a closing `)` from an enclosing call expression.
const SKILL_ROOT_FILTER_RE = new RegExp(
  `(${ID})\\.filter\\((?:` +
    `\\(\\(?(${ID})\\)?=>((?:!\\2\\.builtin&&)?)${thirdPartyDisjunction("2")}\\)` +
    `|\\(?(${ID})\\)?=>((?:!\\4\\.builtin&&)?)${thirdPartyDisjunction("4")}` +
    `)\\)`,
);

// Matches both De Morgan shapes (`cfg.disableAutoUpdate || channel === "static"` and
// `!cfg.disableAutoUpdate && channel !== "static"`), either `===`/`!==` operand order,
// and either clause order, without coupling to `setTimeout` after the condition.
const STATIC_EQ = `(?:"static"===${CHAIN}\\.channel|${CHAIN}\\.channel==="static")`;
const STATIC_NEQ = `(?:"static"!==${CHAIN}\\.channel|${CHAIN}\\.channel!=="static")`;
const DISABLE_AUTO_UPDATE = `${CHAIN}\\.disableAutoUpdate`;
const UPDATE_GUARD_RE = new RegExp(
  `(?:` +
    `(!(?!\\s*!)(?=${DISABLE_AUTO_UPDATE}&&${STATIC_NEQ})|(?<![!\\w$.])(?=${DISABLE_AUTO_UPDATE}\\|\\|${STATIC_EQ}))` +
    `(${DISABLE_AUTO_UPDATE})(&&${STATIC_NEQ}|\\|\\|${STATIC_EQ})` +
    `|(${STATIC_NEQ}&&!|${STATIC_EQ}\\|\\|)(${DISABLE_AUTO_UPDATE})` +
    `)`,
);

/** disable-third-party-plugins: force importThirdPartyPlugins false at every gate. */
const disableThirdPartyPlugins: RegistryEntry = {
  id: "disable-third-party-plugins",
  description: "Never import third-party plugins or skills (scan lists keep only .cursor + .agents)",
  defaultEnabled: true,
  build: () => ({
    ...base("disable-third-party-plugins", "Force importThirdPartyPlugins false"),
    files: [
      {
        file: "*.js",
        anchors: [
          {
            kind: "string",
            find: ".importThirdPartyPlugins||(",
            replace: ".importThirdPartyPlugins&&!1||(",
          },
          {
            kind: "regex",
            find: /([a-zA-Z$_][\w$]*)=[a-zA-Z$_][\w$]*(?:\.[a-zA-Z$_][\w$]*)*\.importThirdPartyPlugins([,;])/,
            replace: "$1=!1$2",
          },
          // skill-root policy chokepoint: every skill-root computation flows
          // through this filter, which drops dirs by their own `thirdParty`
          // metadata. Upstream 2026.12+ hoisted `!builtin` into a pre-filtered
          // array (`Xe = Ye.filter(t => !t.builtin)`) and duplicated the helper
          // in `connect-pool-worker.js` with a renamed callback parameter.
          {
            kind: "regex",
            find: SKILL_ROOT_FILTER_RE,
            replace: "$1.filter(($2$4=>$3$5!$2$4.thirdParty))",
          },
          { kind: "scan-list-filter", keep: SCAN_LIST_KEEP },
          {
            kind: "regex",
            find: /([a-zA-Z$_][\w$]*)=[a-zA-Z$_][\w$]*\??\.enableMarketplacePlugins\b/,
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
        file: "*.js",
        anchors: [
          { kind: "string", find: "thirdPartyExtensibilityEnabled??!0", replace: "thirdPartyExtensibilityEnabled??!1" },
          {
            kind: "regex",
            find: /getThirdPartyExtensibilityEnabled(:[a-zA-Z$_][\w$]*)?=\(\)=>!0/,
            replace: "getThirdPartyExtensibilityEnabled$1=()=>!1",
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
        file: "*.js",
        anchors: [
          // The description text is the only display-only, release-stable
          // site. Upstream renamed it "Cursor Agent" -> "Start the Cursor
          // Agent" and the surrounding minified identifiers change every
          // release, so match the text with an optional verb prefix and append
          // the marker to whatever wording is present. The program NAME literal
          // (`new f.uB,"Cursor Agent")`) is deliberately NOT touched: it
          // feeds the --help usage line. Version/update sources stay pristine.
          {
            kind: "regex",
            find: /\.description\("((?:(?:Start|Run|Launch) (?:the )?)?Cursor Agent)"\)/,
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
          file: "*.js",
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
          file: "*.js",
          anchors: [
            {
              kind: "regex",
              find: UPDATE_GUARD_RE,
              replace: `$1$4(console.error(${JSON.stringify(msg)}),$2$5)$3`,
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
