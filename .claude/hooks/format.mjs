// PostToolUse (Edit|Write): formatea el fichero tocado con Biome. Nunca bloquea.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const input = JSON.parse(readFileSync(0, "utf8"));
const file = String(input?.tool_input?.file_path ?? "");
if (/\.(ts|tsx|js|mjs|json)$/.test(file) && !/node_modules/.test(file)) {
  spawnSync("pnpm", ["exec", "biome", "format", "--write", file], {
    cwd: process.env.CLAUDE_PROJECT_DIR ?? process.cwd(),
    stdio: "ignore",
    shell: process.platform === "win32",
  });
}
