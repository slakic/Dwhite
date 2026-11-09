// npm run backup  → backups/dwhite-<date-time>.db on this PC (outside Docker, so it survives
// deleting the Docker volume). Safe to run while Dwhite and Claude are using the database.
import { mkdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { backupTo, stamp } from "./docker-common.mjs";

const dir = resolve(process.argv[2] ?? "backups");
mkdirSync(dir, { recursive: true });
const file = join(dir, `dwhite-${stamp()}.db`);

try {
  const summary = backupTo(file);
  console.log(summary);
  console.log(`Saved ${file} (${Math.round(statSync(file).size / 1024)} KB)`);
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}
