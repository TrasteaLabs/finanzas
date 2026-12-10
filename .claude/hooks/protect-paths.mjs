// PreToolUse (Edit|Write): bloquea cambios en ficheros que se editan a mano o nunca.
import { readFileSync } from "node:fs";

const input = JSON.parse(readFileSync(0, "utf8"));
const file = String(input?.tool_input?.file_path ?? "").replace(/\\/g, "/");

const blocked = [
  [
    /(^|\/)fixtures\/raw\//,
    "fixtures/raw contiene extractos reales: se pueden leer, pero no se modifican desde Claude",
  ],
  [
    /(^|\/)\.env($|\.(?!example$))/,
    "los ficheros .env no se editan desde Claude (salvo .env.example)",
  ],
  [/(^|\/)pnpm-lock\.yaml$/, "pnpm-lock.yaml lo genera pnpm, no se edita a mano"],
];

for (const [re, reason] of blocked) {
  if (re.test(file)) {
    process.stdout.write(
      JSON.stringify({
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: "deny",
          permissionDecisionReason: `Bloqueado: ${reason}`,
        },
      }),
    );
    process.exit(0);
  }
}
