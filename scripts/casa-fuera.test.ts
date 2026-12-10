/**
 * Nada de casa en lo que irá al repo público (017): todo el árbol de git, no solo el código
 * (también `docs/`, `fixtures/`, `infra/`, `reserva/`, `.claude/` y la raíz). Falla con una palabra
 * de casa (por su huella), un correo personal, una ruta de un PC, un IBAN español con dígitos de
 * control válidos, un equipo de Tailscale (`*.ts.net`, salvo los de ejemplo) o el móvil de casa.
 * Los `.xlsx` se abren y se leen; las imágenes y demás binarios no: se miran a mano. Las reglas, en
 * `casa.ts`; `casa-pendiente.json` es lo que queda por limpiar y solo puede bajar.
 */
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import {
  HOME_WORDS,
  homeWords,
  leaks,
  nameLeaks,
  PRIVATE,
  scanTree,
  tree,
  validIban,
  wordHash,
  xlsxText,
} from "./casa";
import pending from "./casa-pendiente.json";

describe("Lo de casa fuera del repo (017)", { timeout: 60_000 }, () => {
  it("caza lo que promete", () => {
    const sample = [
      "Hecho por Álvaro · Córdoba",
      "C:\\Users\\alguien\\x",
      "cd /c/Users/alguien",
      "escribe a alguien.mas@gmail.com",
      "cuenta ES91 2100 0418 4502 0005 1332",
      "IBAN ES9121000418450200051332 del ejemplo",
      "servidor https://pc.tail1234.ts.net:8787",
      "probado en el OPPO",
      "con ColorOS",
      "ls /home/alguien",
      "cuenta_es91-2100-0418-45-0200051332",
      "hola@trastealabs.com · https://pc.example.ts.net · ES0099990000000000000000 · Alvarado",
      'import { x } from "./src/home/client"; const dir = "~/.finanzas"',
    ].join("\n");
    expect(leaks("x.md", sample).map((l) => l.replace(/ \(.*/, ""))).toEqual(
      Array.from({ length: 11 }, (_, i) => `x.md:${i + 1}`),
    );
    // Las palabras de casa, probadas con una inventada: mayúsculas, camelCase y tildes NFD.
    const zarza = [wordHash("zarzamora"), wordHash("añil")];
    expect(leaks("x.md", "gastos con ZARZAMORA", zarza)).toHaveLength(1);
    expect(leaks("x.ts", "const zarzamoraShare = 1;", zarza)).toHaveLength(1);
    expect(leaks("x.md", "azul añil", zarza)).toHaveLength(1);
    expect(leaks("x.md", "la zarzamoras", zarza)).toEqual([]);
    // Los nombres de fichero, y los documentos que no se saben leer.
    expect(nameLeaks("fixtures/raw/Movimientos ES9121000418450200051332.xlsx")).toHaveLength(1);
    expect(nameLeaks("docs/zarzamora.md", zarza)).toEqual([
      "docs/zarzamora.md:0 (palabra de casa)",
    ]);
    expect(nameLeaks("fixtures/extracto.pdf")).toHaveLength(1);
    expect(nameLeaks("apps/mobile/assets/icon.png")).toEqual([]);
    // La firma, solo donde tiene su porqué.
    const sello = 'SELLO = "Hecho en casa por Álvaro · Córdoba, 2026"';
    expect(leaks("packages/panel/src/acerca.ts", sello)).toEqual([]);
    expect(leaks("packages/panel/src/otra.ts", sello)).toHaveLength(1);
    expect(leaks("packages/panel/src/acerca.ts", "Hecho por Álvaro")).toHaveLength(1);
    // Las huellas: sin tildes ni mayúsculas, una palabra entera.
    expect(HOME_WORDS).toHaveLength(6);
    expect(wordHash("ÁLVARO")).toBe(wordHash("alvaro"));
    expect(homeWords("la zarzamora y la mora", [wordHash("zarzamora")])).toEqual(["zarzamora"]);
    // IBAN: el de ejemplo de la documentación cuadra; uno inventado con la entidad 9999, no.
    expect(validIban("ES9121000418450200051332")).toBe(true);
    expect(validIban("ES0099990000000000000000")).toBe(false);
  });

  it("lee las celdas de un .xlsx", () => {
    const sheet = zipSync({
      "xl/sharedStrings.xml": strToU8("<sst><si><t>BIZUM DE ZARZAMORA</t></si></sst>"),
      "docProps/app.xml": strToU8("<x>nada</x>"),
    });
    const text = xlsxText(sheet);
    expect(text).toContain("BIZUM DE ZARZAMORA");
    expect(leaks("f.xlsx", text, [wordHash("zarzamora")])).toHaveLength(1);
  });

  it("solo se salta el encargo de antes del corte (017)", () => {
    const skipped = (f: string) => PRIVATE.some((p) => f.startsWith(p));
    expect(skipped("docs/encargos/017-publica/plan.md")).toBe(true);
    expect(skipped("docs/encargos/018-empezar-de-cero/plan.md")).toBe(false);
  });

  it("el árbol que se publicará no lleva nada de casa (lo pendiente, solo baja)", () => {
    const files = tree();
    expect(files.length).toBeGreaterThan(300);
    const byFile = scanTree(files);
    const known = new Set<string>(pending);
    // Un fichero nuevo con algo de casa: ahí está el fallo.
    expect([...byFile].filter(([f]) => !known.has(f)).flatMap(([, l]) => l)).toEqual([]);
    // Un fichero de la lista que ya está limpio (o ya no está): fuera de la lista.
    expect([...known].filter((f) => !byFile.has(f))).toEqual([]);
  });
});
