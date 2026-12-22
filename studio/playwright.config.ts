import { defineConfig } from "@playwright/test";
const port = Number(process.env.E2E_PORT || 8799);
export default defineConfig({
  testDir: "e2e", timeout: 60_000, fullyParallel: true, workers: 3,
  use: { baseURL: `http://localhost:${port}`, locale: "es-PE" },
  webServer: {
    command: "npm run build && npm run start", url: `http://localhost:${port}/api/health`, reuseExistingServer: false,
    env: { PORT: String(port), DATA_DIR: `./data/e2e-${port}`, MOTOR: "mock" },
  },
});
