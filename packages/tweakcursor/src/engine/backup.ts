import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import type { Installation } from "./discovery.js";

export const BACKUP_DIR_NAME = ".tweakcursor-backup";

export interface BackupManifest {
  createdAt: string;
  version: string;
  /** relPath -> sha256 of the pristine content */
  files: Record<string, string>;
}

export function backupDir(install: Installation): string {
  return path.join(install.path, BACKUP_DIR_NAME);
}

function sha256(buf: Buffer): string {
  return createHash("sha256").update(buf).digest("hex");
}

export function hasBackup(install: Installation): boolean {
  return existsSync(path.join(backupDir(install), "manifest.json"));
}

export function readManifest(install: Installation): BackupManifest | null {
  const p = path.join(backupDir(install), "manifest.json");
  if (!existsSync(p)) return null;
  return JSON.parse(readFileSync(p, "utf8")) as BackupManifest;
}

/**
 * Snapshots relFiles into <install>/.tweakcursor-backup/. Keeps the existing
 * pristine backup unless opts.force. Returns the files backed up ([] when kept).
 *
 * The snapshot is built in a sibling temp dir and renamed into place, so an
 * interrupted run can never leave a backup-looking directory that has no
 * manifest (the shape that made a crashed apply look recoverable when it was
 * not). Files that do not exist are skipped: applyPatches owns the "file not
 * found" failure and keeps its own no-write guarantee, so a missing path must
 * never turn into a raw ENOENT here before any anchor has been validated.
 */
export function createBackup(
  install: Installation,
  relFiles: string[],
  opts: { force?: boolean } = {},
): string[] {
  if (hasBackup(install) && !opts.force) return [];
  const dir = backupDir(install);
  const staging = `${dir}.tmp-${process.pid}`;
  const manifest: BackupManifest = {
    createdAt: new Date().toISOString(),
    version: install.version,
    files: {},
  };
  const backed: string[] = [];

  rmSync(staging, { recursive: true, force: true });
  mkdirSync(staging, { recursive: true });
  try {
    for (const rel of relFiles) {
      const src = path.join(install.path, rel);
      if (!existsSync(src)) continue;
      const content = readFileSync(src);
      const dest = path.join(staging, rel);
      mkdirSync(path.dirname(dest), { recursive: true });
      copyFileSync(src, dest);
      manifest.files[rel] = sha256(content);
      backed.push(rel);
    }
    // manifest lands with the payload, never before it
    writeFileSync(
      path.join(staging, "manifest.json"),
      `${JSON.stringify(manifest, null, 2)}\n`,
      "utf8",
    );
    // reclaim any prior (including manifest-less) directory only once the
    // replacement is complete, so the window where neither exists is tiny
    rmSync(dir, { recursive: true, force: true });
    renameSync(staging, dir);
  } catch (err) {
    rmSync(staging, { recursive: true, force: true });
    throw err;
  }
  return backed;
}

/** Restores every file in the manifest. Returns restored relPaths. */
export function restoreBackup(install: Installation): string[] {
  const manifest = readManifest(install);
  if (!manifest) throw new Error(`No backup found at ${backupDir(install)}`);
  const restored: string[] = [];
  for (const rel of Object.keys(manifest.files)) {
    copyFileSync(path.join(backupDir(install), rel), path.join(install.path, rel));
    restored.push(rel);
  }
  return restored;
}
