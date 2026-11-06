# Proflow Cursor Constitution

## Core Principles

### I. Reversible by Default (NON-NEGOTIABLE)

Every mutation of a user's installation MUST be undoable without reinstalling anything.

- The first apply snapshots every file it may touch into `<install>/.tweakcursor-backup/`
  together with a sha256 manifest. No write may happen before that snapshot exists.
- Every apply MUST restore pristine files from the backup before patching. Applies are
  therefore non-additive and idempotent: running apply twice MUST NOT double-apply an edit.
- Patches run through one pipeline (restore → patch → parse gate → write → smoke verify),
  including cosmetic ones. A theme edit gets the same safety as a behavioral edit.
- `--restore` MUST always be available and MUST be a safe no-op when no backup exists, so
  scripts can call it unconditionally.

**Rationale**: the tool edits proprietary software the user cannot casually reinstall or
repair by hand. If an apply can leave an install broken with no way back, the tool is worse
than the manual hacking it replaces.

### II. Isolated, Loud Failure (NON-NEGOTIABLE)

A patch is atomic; a run is best-effort; nothing fails silently.

- Atomicity is per patch, across all its files and anchors: if one anchor misses, or one
  candidate file fails the parse gate, that patch writes nothing. Half-applied patches are
  forbidden.
- One failing patch MUST NOT block the others (posture B). A drifted anchor on one patch
  cannot cost the user the rest of their selection.
- Unverified-version attempts, failed anchors, and automatic restores MUST be reported
  loudly on stderr. No failure may be reduced to a quiet line or a swallowed exception.
- Exit codes are a public contract: `0` ok, `1` user error, `2` some patches failed,
  `3` smoke verify failed and the install was auto-restored. Changing this contract, or
  adding a code, is a MAJOR amendment.
- Non-TTY invocations without `-y` MUST be refused rather than left to hang on a hidden
  prompt.

**Rationale**: users run this against the agent they work in all day. Silent degradation is
the only unrecoverable failure mode that remains once backups exist.

### III. Patcher-Only, No Proprietary Code (NON-NEGOTIABLE)

The repository, the published tarball, and CI artifacts contain this project's code only.

- No Anysphere code — bundles, chunks, excerpts, or string dumps — may be committed. The
  repository ships a patcher that edits files already installed on the user's own machine.
- Every committed fixture MUST be synthetic and hand-written to mimic anchor shapes. Real
  chunks for local debugging live only in the gitignored `test/.local-fixtures/`.
- `dist/` MUST NOT contain Anysphere strings. The `files: ["dist"]` whitelist is the
  enforcement surface; `--dry-run` pack inspection is part of release.
- The README keeps a prominent non-affiliation and Terms-of-Service disclaimer. Removing or
  softening it is an owner decision, not a maintainer edit.
- If a requested feature cannot be built without vendoring upstream code, it is out of
  scope — say so rather than bending this principle.

**Rationale**: this is the project's legal and ethical footing. It is also why the tool can
be published at all; a single fixture commit would undermine the entire distribution claim.

### IV. Behavior-First Testing at the Real Seam

Tests assert external behavior — exit codes, stderr/stdout text, on-disk file contents,
rendered terminal frames — never internal helper shape.

- **Primary seam**: spawn `dist/cli.js` against a copied synthetic fixture install with a
  fully sandboxed environment (`TWEAKCURSOR_INSTALL_PATH`, `TWEAKCURSOR_CONFIG_DIR`,
  `TWEAKCURSOR_CLI_CONFIG_PATH`, a fake `HOME`).
- **Secondary seam**: `ink-testing-library` drives the real Ink component tree with real
  keystrokes, asserting on frames and on-disk effects.
- **Engine unit tests** are reserved for failure modes unreachable through those seams:
  per-anchor failure reasons, multi-file atomicity, dry-run, backup manifest integrity,
  occurrence indexing, sandbox denial. They are the exception, not the default.
- The suite MUST refuse to touch a real installation when no explicit path is provided, so
  that running tests can never damage the developer's machine.
- No Anysphere code may enter a test, including as a fixture (see Principle III).

**Rationale**: the product *is* its CLI surface and its safety guarantees. A test that mocks
the patcher proves nothing about whether an apply is atomic or a bundle still boots.

### V. Honest Verification Claims

"Verified" means verified, and unverified work is labeled as such.

- A patch declares `verifiedVersions`. A version is listed only after every anchor was
  confirmed against a real bundle of that version, by occurrence count, with uniqueness
  confirmed where the anchor requires it.
- Unverified versions are attempted anyway (posture B), but always behind the loud
  UNVERIFIED block. Best-effort is never presented as supported.
- When upstream drifts, the correct response is to re-verify and update the anchors — not to
  widen a claim, relax an occurrence count, or quiet the warning.
- `doctor` reports the verification matrix, so the claim is inspectable by users rather than
  trusted from a README table.

**Rationale**: the tool's entire value proposition rests on "verified against this version."
An inflated claim converts a safe best-effort attempt into a silent mispatch.

## Technical Constraints

- **Runtime**: Node.js ≥ 20, ESM (`"type": "module"`), NodeNext module resolution, `strict`
  TypeScript, `verbatimModuleSyntax`, `isolatedModules`. Node 20–22 spell the sandbox flag
  `--experimental-permission`; 23.5+ spell it `--permission` — selected at runtime, never
  hardcoded to one spelling.
- **Platforms**: macOS and Linux only. Windows support is out of scope and adding it is a
  MAJOR amendment.
- **Layout**: npm workspaces monorepo; each package is independently buildable and
  publishable. `packages/tweakcursor` is the only publishable package today; the release
  workflow iterates `packages/*` so that stays true as the workspace grows.
- **Dependency direction**: the engine (`src/engine/*`) is UI-free — no Ink, no React, no
  commander. CLI (`src/commands/*`) and TUI (`src/tui/*`) both depend on the engine; the
  engine never depends on either.
- **Automation parity**: every TUI action MUST have a CLI-flag equivalent. A capability that
  exists only in the wizard cannot be used in CI.
- **Config writes are merge-only**: unknown keys in `~/.cursor/cli-config.json` are preserved.
  Where an official upstream mechanism exists (e.g. `disableAutoUpdate`,
  `channel: "static"`), use it instead of patching internals. Patching is the fallback for
  behavior upstream refuses to expose, not the first resort.
- **Untrusted code** (`adhoc-patch --script`) runs under Node's permission model with no
  filesystem write, no network, and no subprocess; reads are limited to the resolved script,
  input, and runner paths.

## Development Workflow & Release Gates

- **Gate order is fixed**: `typecheck` → `build` → `test`, locally and in CI. A green test
  run on a stale build is not a green build.
- **CI matrix** is macOS + Ubuntu × Node 20/22/24. A single red cell blocks merge.
- **Commits follow Conventional Commits.** Release notes are generated from commit messages
  between tags, so the message is the changelog — an untyped commit is a lost entry.
- **Releases are tag-driven** (`v*`). The tag names the release. A tag that does not match
  the version in `packages/*/package.json` is retroactive: it creates notes and MUST NOT
  publish.
- **Publishing uses npm trusted publishing over OIDC.** No `NPM_TOKEN` may be introduced
  into this repository. `--provenance` stays explicit so a release fails when an attestation
  cannot be produced, instead of silently shipping unsigned.
- **Runbook stays current**: `docs/releasing.md` documents the release mechanism; any change
  to the mechanism updates that document in the same PR.
- **Upstream drift is a scheduled obligation**: when a new cursor-agent version is reported,
  re-verify anchors and bump `verifiedVersions` before shipping (Principle V).

## Governance

This constitution supersedes ad-hoc practice, informal convention, and convenience
shortcuts. Where a shortcut conflicts with a principle, the principle wins; the path forward
is an amendment, not a waiver granted after the fact.

- **Amendments**: propose as a PR that touches `.specify/memory/constitution.md` and, when
  required, the dependent documents. State the principle affected, the rationale, and the
  version bump. Merge requires owner approval. The Sync Impact Report comment is removed
  before committing.
- **Versioning**: MAJOR when a principle is removed, redefined, or a NON-NEGOTIABLE guarantee
  is weakened — including exit-code contract changes and dropped platform support. MINOR when
  a principle or section is added or guidance materially expands. PATCH for wording,
  clarification, and typo fixes.
- **Compliance review**: every PR and review states which principles the change touches and
  confirms compliance. A change that bypasses a principle — a network call added to the apply
  path, a fixture containing upstream code, a token where OIDC belongs — MUST be rejected,
  not grandfathered.
- **Precedence of guidance**: runtime contributor guidance lives in `docs/releasing.md`,
  `docs/specs/`, and the package READMEs. Those documents MUST NOT contradict this
  constitution; when they do, this document is authoritative and they are corrected.

**Version**: 1.0.0 | **Ratified**: 2026-11-06 | **Last Amended**: 2026-11-06
