import { defineConfig, devices } from "@playwright/test";
import { rmSync } from "node:fs";

const PORT = 5199;
const DB = "data/e2e.db";

// Fresh database per run (main process only; workers re-load this config).
if (!process.env.TEST_WORKER_INDEX) {
  for (const suffix of ["", "-wal", "-shm"]) rmSync(DB + suffix, { force: true });
}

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
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } }],
  webServer: {
    command: "npm run build && node dist/server/main.js",
    url: `http://127.0.0.1:${PORT}/api/health`,
    env: { DWHITE_PORT: String(PORT), DWHITE_DB: DB },
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
