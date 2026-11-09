// Helpers shared by the backup and restore scripts (run on your PC, not in the container).
import { spawnSync } from "node:child_process";

export const CONTAINER = "dwhite";
export const VOLUME = "dwhite_dwhite-data";
export const IMAGE = "dwhite:local";

/** Runs a command, returning trimmed stdout; throws with stderr on failure. */
export function run(cmd, args, { allowFail = false } = {}) {
  const r = spawnSync(cmd, args, { encoding: "utf8" });
  if (r.error) throw r.error;
  if (r.status !== 0 && !allowFail) {
    throw new Error(`${cmd} ${args.join(" ")} failed:\n${(r.stderr || r.stdout).trim()}`);
  }
  return { ok: r.status === 0, out: (r.stdout ?? "").trim(), err: (r.stderr ?? "").trim() };
}

export function containerRunning() {
  const r = run("docker", ["inspect", "-f", "{{.State.Running}}", CONTAINER], { allowFail: true });
  return r.ok && r.out === "true";
}

/** Local timestamp for file names: 2026-11-06-1712. */
export function stamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/** Copies a consistent backup of the live database to `destPath` on this PC. */
export function backupTo(destPath) {
  if (!containerRunning()) throw new Error(`The ${CONTAINER} container is not running. Start it with: docker compose up -d`);
  const tmp = `/tmp/dwhite-backup-${process.pid}.db`;
  try {
    const r = run("docker", ["exec", CONTAINER, "node", "dist/server/backup.js", tmp]);
    run("docker", ["cp", `${CONTAINER}:${tmp}`, destPath]);
    return r.out;
  } finally {
    run("docker", ["exec", CONTAINER, "rm", "-f", tmp], { allowFail: true });
  }
}
