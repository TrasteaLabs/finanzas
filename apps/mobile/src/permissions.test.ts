import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

// Constitución R20: ningún permiso de SMS. El patrón no escribe el nombre del permiso entero
// para que `grep -r` sobre apps/mobile siga vacío.
const SMS_PERMISSION = /android\.permission\.\w*SMS\b/;
// Encargo 004 (H1): la app de producción no lee notificaciones. El lector está en
// `reserva/lector-notificaciones/`, fuera de la compilación.
const LISTENER = /NotificationListenerService|BIND_NOTIFICATION_LISTENER_SERVICE/;
const LISTENER_MODULE = "notification-listener";
const IMPORTS_LISTENER = new RegExp(
  `(?:from|import|require\\()\\s*["'][^"']*${LISTENER_MODULE}["']`,
);

const appDir = join(import.meta.dirname, "..");
const read = (path: string) => readFileSync(join(appDir, path), "utf8");
// Solo existe en local, después de `expo prebuild`; en CI se comprueban las fuentes.
const generatedManifest = "android/app/src/main/AndroidManifest.xml";

/** Ficheros bajo `dir` (relativos a `apps/mobile`), sin entrar en `node_modules` ni en `android/` generado. */
function filesUnder(dir: string, keep: (path: string) => boolean): string[] {
  const found: string[] = [];
  const walk = (absolute: string) => {
    for (const entry of readdirSync(absolute, { withFileTypes: true })) {
      const path = join(absolute, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "node_modules") continue;
        if (relative(appDir, path) === "android") continue;
        walk(path);
      } else if (keep(path)) {
        found.push(relative(appDir, path).replaceAll("\\", "/"));
      }
    }
  };
  walk(join(appDir, dir));
  return found;
}

const moduleManifests = () =>
  filesUnder("modules", (path) => path.endsWith("AndroidManifest.xml")).filter((path) =>
    /^modules\/[^/]+\/android\//.test(path),
  );

describe("permisos de Android", () => {
  it("app.json no pide permisos de SMS ni el acceso a notificaciones", () => {
    const app = JSON.parse(read("app.json"));
    const permissions: string[] = app.expo.android?.permissions ?? [];
    expect(permissions.filter((p) => /SMS/.test(p))).toEqual([]);
    expect(permissions.filter((p) => LISTENER.test(p))).toEqual([]);
  });

  it("los módulos nativos tienen manifest y ninguno pide SMS", () => {
    const manifests = moduleManifests();
    expect(manifests.length).toBeGreaterThan(0);
    for (const manifest of manifests) expect(read(manifest), manifest).not.toMatch(SMS_PERMISSION);
  });

  it("ningún módulo nativo declara el lector de notificaciones", () => {
    for (const manifest of moduleManifests())
      expect(read(manifest), manifest).not.toMatch(LISTENER);
  });

  it("el módulo del lector no está en la app", () => {
    expect(existsSync(join(appDir, "modules", LISTENER_MODULE))).toBe(false);
  });

  it("ningún fichero TypeScript de la app importa el lector", () => {
    const sources = filesUnder(".", (path) => /\.tsx?$/.test(path));
    expect(sources.length).toBeGreaterThan(0);
    expect(sources.filter((path) => IMPORTS_LISTENER.test(read(path)))).toEqual([]);
  });

  it.runIf(existsSync(join(appDir, generatedManifest)))(
    "el manifest generado no pide SMS ni declara el lector de notificaciones",
    () => {
      expect(read(generatedManifest)).not.toMatch(SMS_PERMISSION);
      expect(read(generatedManifest)).not.toMatch(LISTENER);
    },
  );
});
