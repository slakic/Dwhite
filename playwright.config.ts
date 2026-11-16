import { defineConfig, devices } from "@playwright/test";
import { rmSync } from "node:fs";

const PORT = 5199;
// Own folder, so backups made by tests stay out of the dev database's data/backups.
const DIR = "data/e2e";
const DB = `${DIR}/dwhite.db`;

// Fresh database per run (main process only; workers re-load this config).
if (!process.env.TEST_WORKER_INDEX) rmSync(DIR, { recursive: true, force: true });

export default defineConfig({
  testDir: "e2e",
  fullyParallel: false,
  workers: 1,
  reporter: "list",
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    viewport: { width: 1440, height: 900 },
    trace: "retain-on-failure",
  },
  projects: [
    // A new database opens on the welcome screen; skip it so the other tests start on the board.
    { name: "setup", testMatch: /.setup.ts$/ },
    { name: "chromium", dependencies: ["setup"], use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } },
  ],
  webServer: {
    command: "npm run build && node dist/server/main.js",
    url: `http://127.0.0.1:${PORT}/api/health`,
    env: { DWHITE_PORT: String(PORT), DWHITE_DB: DB },
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
