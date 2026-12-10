/**
 * Medida del acierto (encargo 001, H10), versión de CI: el juego inventado de
 * `fixtures/inventados/categorizacion/eval.json` y el proveedor falso. Ninguna llamada real.
 */
import { createHash } from "node:crypto";
import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AiProvider, AiUnavailableError } from "@finanzas/ai";
import { FakeProvider, type FakeStep } from "@finanzas/ai/fake";
import { normalizeMerchant } from "@finanzas/categorizer";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb } from "../db/db";
import { apiClient, FIXTURES, myInvestorCsv, testManifest } from "../server/test-support";
import { main } from "./eval-categorizer";

interface EvalMovement {
  date: string;
  description: string;
  amountCents: number;
  categoryId: string;
}
const { movements } = JSON.parse(readFileSync(`${FIXTURES}categorizacion/eval.json`, "utf8")) as {
  movements: EvalMovement[];
};

/** "2026-09-01", -4520 → ["01/09/2026", concepto, "-45,20"]. */
const csvRow = (m: EvalMovement): [string, string, string] => {
  const [y, mo, d] = m.date.split("-");
  const abs = Math.abs(m.amountCents);
  const amount = `${m.amountCents < 0 ? "-" : ""}${Math.floor(abs / 100)},${String(abs % 100).padStart(2, "0")}`;
  return [`${d}/${mo}/${y}`, m.description, amount];
};

let dir: string;
let path: string;

/** Base en un fichero con el juego inventado, importado y con la categoría buena puesta a mano. */
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "eval-categorizer-"));
  path = join(dir, "copia.sqlite");
  const db = openDb(path);
  const api = apiClient(db, testManifest({ a: ["a.csv"], b: [] }));
  expect((await api.upload("a.csv", myInvestorCsv(movements.map(csvRow)))).status).toBe(200);
  const set = db.prepare(
    `UPDATE journal_entries SET category_id = ?, category_source = 'MANUAL'
     WHERE description = ? AND id IN (SELECT entry_id FROM splits WHERE position = 0 AND amount_cents = ?)`,
  );
  for (const m of movements) set.run(m.categoryId, m.description, m.amountCents);
  db.close();
});
afterEach(() => {
  chmodSync(path, 0o644);
  rmSync(dir, { recursive: true, force: true });
});

/** La IA falsa: acierta casi todo, con unos cuantos casos de cada tipo. */
const truth = new Map(movements.map((m) => [normalizeMerchant(m.description), m.categoryId]));
const SPECIAL: Record<string, FakeStep> = {
  "4X7": { answer: { categoryId: null, confidence: 0.3, explanation: "Ni idea." } },
  "CARGO REF": { answer: { categoryId: "compras", confidence: 0.95, explanation: "Mal." } },
  FRUTERIA: { answer: { categoryId: "comida", confidence: 0.95, explanation: "Comida." } },
  CINES: { answer: { nada: true } },
  PIZZERIA: { answer: { categoryId: "restaurantes", confidence: 0.6, explanation: "¿Bar?" } },
};
const fake = () =>
  new FakeProvider((req) => {
    const d = req.movement.description;
    const special = Object.entries(SPECIAL).find(([k]) => d.includes(k));
    return {
      ...(special?.[1] ?? {
        answer: { categoryId: truth.get(d) ?? null, confidence: 0.95, explanation: "Lo conozco." },
      }),
      usage: { inputTokens: 1000, outputTokens: 100 },
    };
  });

function run(args: string[], provider: AiProvider | null = fake()) {
  const out: string[] = [];
  const err: string[] = [];
  const code = main(args, {
    out: (l) => out.push(l),
    err: (l) => err.push(l),
    now: () => "2026-11-02T09:00:00.000Z",
    env: {},
    provider,
  });
  return code.then((c) => ({ code: c, out, err }));
}

const snapshot = () => ({
  files: readdirSync(dir).sort(),
  hash: createHash("sha256").update(readFileSync(path)).digest("hex"),
});

describe("eval:categorizer (H10)", () => {
  it("imprime la precisión en lo autoasentado, el % a revisión y el coste por mes", async () => {
    const provider = fake();
    const { code, out, err } = await run(["--", path], provider);
    expect(err).toEqual([]);
    expect(code).toBe(0);
    // 30 movimientos: 3 de personas no se mandan; 27 en 24 comercios (una llamada por comercio).
    expect(provider.calls).toHaveLength(24);
    expect(out).toEqual([
      "Proveedor: fake. Comercios a medir: 24 de 24.",
      "Movimientos medidos: 30 (24 llamadas a la IA).",
      // 24 solos: 23 buenos (uno con el grupo en vez del detalle) y uno malo.
      "Se asentarían solos: 24 (80,0 %). Precisión: 95,8 % (objetivo ≥ 90 %); exacta, sin contar el grupo: 91,7 %.",
      "A revisión: 6 (20,0 %): dudosos 2, respuesta no válida 1, personas o sin concepto 3.",
      expect.stringMatching(
        /^Coste de esta medida: 0,0000 €\. Estimado al mes: 0,0000 € \(24 comercios en 2 meses\)\.$/,
      ),
    ]);
    // Solo cifras: ni conceptos ni importes de los movimientos.
    const text = out.join("\n");
    for (const m of movements) expect(text).not.toContain(normalizeMerchant(m.description));
    // A la IA solo va lo saneado (concepto, importe, dirección) y las categorías sin campos de más.
    expect(Object.keys(provider.calls[0]?.movement ?? {}).sort()).toEqual([
      "amountCents",
      "description",
      "direction",
    ]);
    expect(provider.calls[0]?.categories.every((c) => !("parentId" in c))).toBe(true);
  });

  it("el coste usa la tabla de precios del modelo y se reparte en los meses de la copia", async () => {
    const inner = fake();
    // El falso con el id de Haiku: 1000 + 100 tokens = 139 millonésimas de euro por llamada.
    const priced: AiProvider = {
      id: "fake",
      canSearch: true,
      classify: async (req, signal) => ({
        ...(await inner.classify(req, signal)),
        model: "claude-haiku-5-5",
      }),
    };
    const { out } = await run([path], priced);
    expect(out[4]).toBe(
      "Coste de esta medida: 0,0033 €. Estimado al mes: 0,0017 € (24 comercios en 2 meses).",
    );
  });

  it("abre la base en solo lectura y no escribe ningún fichero", async () => {
    chmodSync(path, 0o444);
    const before = snapshot();
    expect((await run([path])).code).toBe(0);
    expect(snapshot()).toEqual(before);
  });

  it("con --limit mide solo los comercios con más movimientos", async () => {
    const provider = fake();
    const { code, out } = await run([path, "--limit", "2"], provider);
    expect(code).toBe(0);
    expect(provider.calls).toHaveLength(2);
    expect(out[0]).toBe("Proveedor: fake. Comercios a medir: 2 de 24.");
    expect(out[1]).toBe("Movimientos medidos: 4 (2 llamadas a la IA).");
    expect(out[5]).toMatch(/^Ojo: es una muestra de 2 de 24 comercios/);
  });

  it("un movimiento cuya categoría está archivada queda fuera de la medida", async () => {
    const db = openDb(path);
    db.prepare("UPDATE categories SET archived = 1 WHERE id = 'seguros-impuestos'").run();
    db.close();
    const provider = fake();
    const { code, out } = await run([path], provider);
    expect(code).toBe(0);
    expect(provider.calls).toHaveLength(23);
    expect(out[1]).toBe("Movimientos medidos: 29 (23 llamadas a la IA).");
    expect(out.at(-1)).toBe(
      "Fuera de la medida: 1 movimientos cuya categoría está archivada (la IA no puede elegirla).",
    );
    expect(out.some((l) => l.startsWith("Ojo:"))).toBe(false);
  });

  it("uso incorrecto, base que no existe o sin IA", async () => {
    for (const args of [[], [path, "otra"], [path, "--limit"], [path, "--limit", "0"], ["--x"]]) {
      const { code, err } = await run(args);
      expect(code).toBe(2);
      expect(err[0]).toMatch(/^Uso:/);
    }
    expect((await run([join(dir, "no-existe.sqlite")])).code).toBe(2);
    const none = await run([path], null);
    expect(none.code).toBe(1);
    expect(none.err[0]).toMatch(/No hay IA configurada/);
  });

  it("si la IA no responde, corta la medida con el código; un error suelto cuenta como no válido", async () => {
    const down = await run(
      [path],
      new FakeProvider(() => ({ error: new AiUnavailableError("RATE_LIMIT") })),
    );
    expect(down.code).toBe(1);
    expect(down.err).toEqual(["La IA no respondió (RATE_LIMIT) tras 0 llamadas: medida cortada."]);

    const odd = await run([path], new FakeProvider(() => ({ error: new TypeError("raro") })));
    expect(odd.code).toBe(0);
    expect(odd.out[3]).toBe(
      "A revisión: 30 (100,0 %): dudosos 0, respuesta no válida 27, personas o sin concepto 3.",
    );
  });

  it("avisa si hay un -wal junto a la copia", async () => {
    writeFileSync(`${path}-wal`, "");
    const { code, err } = await run([path]);
    expect(code).toBe(0);
    expect(err[0]).toMatch(/fichero -wal/);
  });
});
