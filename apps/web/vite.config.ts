import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// En desarrollo, la API corre aparte (`pnpm dev`, puerto 8787): Vite le pasa /api y /health.
// `vite preview` (las medidas de fluidez, encargo 005) hace lo mismo; `MEDIR_API` cambia el destino.
const api = process.env.MEDIR_API ?? "http://127.0.0.1:8787";

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      "/api": "http://127.0.0.1:8787",
      "/health": "http://127.0.0.1:8787",
    },
  },
  preview: {
    proxy: {
      "/api": api,
      "/health": api,
    },
  },
  build: { outDir: "dist", emptyOutDir: true },
});
