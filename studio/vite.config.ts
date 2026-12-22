import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  root: "src/web",
  plugins: [react()],
  build: { outDir: "../../dist", emptyOutDir: true },
  server: { port: 5180, proxy: { "/api": `http://localhost:${process.env.PORT || 8790}` } },
});
