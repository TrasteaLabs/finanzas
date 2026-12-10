/**
 * Empaqueta el servidor y la CLI con esbuild: `dist/server.js`, `dist/cli.js` y `dist/libro-nuevo.js`, autocontenidos
 * (incluyen los paquetes del workspace y las dependencias). En producción no se usa tsx.
 */
import { rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const here = new URL(".", import.meta.url);
const dist = new URL("dist/", here);
rmSync(dist, { recursive: true, force: true });

await build({
  absWorkingDir: fileURLToPath(here),
  entryPoints: {
    server: "src/server.ts",
    cli: "src/cli/import.ts",
    "libro-nuevo": "src/cli/libro-nuevo.ts",
  },
  outdir: "dist",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  sourcemap: true,
  logLevel: "info",
  // Las dependencias CommonJS empaquetadas en ESM a veces llaman a `require`.
  banner: {
    js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);",
  },
});
