import { defineConfig } from "vitest/config";
export default defineConfig({ test: {
    // Un segundo, lo normal, no alcanza en un CI cargado (L73).
    expect: { poll: { timeout: 10_000 } }, environment: "node", include: ["tests/**/*.test.ts"], testTimeout: 30_000 } });
