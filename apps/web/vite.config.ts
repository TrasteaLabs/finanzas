import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

/** Los ficheros de una carpeta, con su ruta desde ella y barras de URL. */
function ficheros(dir: string, base = dir): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory()
      ? ficheros(join(dir, d.name), base)
      : [relative(base, join(dir, d.name)).split(sep).join("/")],
  );
}

/**
 * El service worker (019): `sw/sw.js` con la versión de esta compilación y la lista de lo que
 * guarda delante. La versión sale del contenido (las huellas de los ficheros, `index.html` y el
 * propio service worker): si nada cambia, el navegador no instala nada nuevo; si algo cambia, sí.
 */
function serviceWorker(): Plugin {
  const fuente = join(import.meta.dirname, "sw", "sw.js");
  const publicos = join(import.meta.dirname, "public");
  return {
    name: "finanzas-service-worker",
    apply: "build",
    enforce: "post",
    generateBundle(_options, bundle) {
      const sw = readFileSync(fuente, "utf8");
      const precache = [
        ...Object.keys(bundle).filter((f) => f !== "index.html"),
        ...ficheros(publicos),
      ]
        .map((f) => `/${f}`)
        .sort();
      const index = bundle["index.html"];
      const hash = createHash("sha256")
        .update(precache.join("\n"))
        .update(index && index.type === "asset" ? String(index.source) : "")
        .update(sw)
        .digest("hex")
        .slice(0, 12);
      this.emitFile({
        type: "asset",
        fileName: "sw.js",
        source: `self.__SW_MANIFEST__ = ${JSON.stringify({ version: hash, precache })};\n${sw}`,
      });
    },
  };
}

// En desarrollo, la API corre aparte (`pnpm dev`, puerto 8787): Vite le pasa /api y /health.
// `vite preview` (las medidas de fluidez, encargo 005) hace lo mismo; `MEDIR_API` cambia el destino.
const api = process.env.MEDIR_API ?? "http://127.0.0.1:8787";

export default defineConfig({
  plugins: [react(), serviceWorker()],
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
