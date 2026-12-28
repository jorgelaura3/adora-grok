import { defineConfig } from "@playwright/test";
const port = Number(process.env.E2E_PORT || 8799);
export default defineConfig({
  testDir: "e2e", timeout: 60_000, fullyParallel: true, workers: 3,
  use: {
    baseURL: `http://localhost:${port}`, locale: "es-PE",
    // Como quien ya vio la guía; `guia.spec.ts` la prueba con un navegador nuevo.
    storageState: { cookies: [], origins: [{ origin: `http://localhost:${port}`, localStorage: [{ name: "adora-guia", value: JSON.stringify(["inicio", "rapido", "pasos", "detalle"]) }] }] },
  },
  webServer: {
    command: "npm run build && npm run start", url: `http://localhost:${port}/api/health`, reuseExistingServer: false,
    // Montaje chico: aquí se prueban pantallas, y en CI a tamaño completo no termina a tiempo.
    env: { PORT: String(port), DATA_DIR: `./data/e2e-${port}`, MOTOR: "mock", VIDEO_SALIDA: "360x640" },
  },
});
