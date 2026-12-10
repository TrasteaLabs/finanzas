/**
 * Medida del acierto de la IA (encargo 001, H10). La ejecuta el usuario, con su clave, sobre una
 * COPIA local de la base (nunca la de producción):
 *
 *   pnpm run eval:categorizer -- <copia de la base> [--limit <comercios>]
 *
 * Lee, en solo lectura y sin crear ningún fichero, los movimientos del banco que ya tienen una
 * categoría puesta por regla o a mano. Los clasifica con la IA como si fueran nuevos (una llamada
 * por comercio, como el servidor) e imprime solo cifras: la precisión en lo que asentaría sola
 * (objetivo ≥ 90 %), el % que mandaría a revisión y el coste estimado al mes. Nunca enseña
 * conceptos ni importes.
 * Código de salida: 0 hecho, 1 la IA no responde o no hay IA, 2 uso incorrecto.
 */
import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  type AiProvider,
  AiUnavailableError,
  CLAUDE_TIMEOUT_MS,
  createProvider,
  estimateCostMicroEur,
} from "@finanzas/ai";
import { resolveAiAnswer } from "@finanzas/categorizer/ai-decision";
import {
  type AiMovement,
  isPersonMovement,
  sanitizeForAi,
  toAiMovement,
} from "@finanzas/categorizer/ai-input";
import { type BookContext, bookContext, withDescriptions } from "../ai/context";
import type { Io } from "./import";

const USAGE = "Uso: pnpm run eval:categorizer -- <copia de la base> [--limit <comercios>]";
/** Comercios que se mandan como mucho, si no se dice otra cosa (≈ 1 céntimo cada uno). */
export const DEFAULT_LIMIT = 200;

export interface EvalIo extends Io {
  /** Los tests inyectan un proveedor falso. Por defecto, el de `AI_PROVIDER`. */
  provider?: AiProvider | null;
}

interface Movement {
  categoryId: string;
  month: string;
}

interface Category {
  id: string;
  name: string;
  kind: "EXPENSE" | "INCOME";
  parentId: string | null;
  parent?: string;
}

/**
 * Abre la copia en solo lectura e inmutable: SQLite no crea `-wal` ni `-shm` y no puede escribir.
 */
export function openReadOnly(path: string): DatabaseSync {
  const url = pathToFileURL(path);
  url.searchParams.set("immutable", "1");
  return new DatabaseSync(url, { readOnly: true });
}

function readCategories(db: DatabaseSync): Category[] {
  const rows = db
    .prepare(
      `SELECT c.id, c.name, c.kind, c.parent_id, p.name AS parent FROM categories c
       LEFT JOIN categories p ON p.id = c.parent_id
       WHERE c.archived = 0 AND (p.id IS NULL OR p.archived = 0)
       ORDER BY COALESCE(p.position, c.position), c.parent_id IS NOT NULL, c.position, c.id`,
    )
    .all() as Array<{
    id: string;
    name: string;
    kind: "EXPENSE" | "INCOME";
    parent_id: string | null;
    parent: string | null;
  }>;
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    kind: r.kind,
    parentId: r.parent_id,
    ...(r.parent === null ? {} : { parent: r.parent }),
  }));
}

/** Movimientos del banco con categoría puesta por regla o a mano, sin transferencias propias. */
function readMovements(db: DatabaseSync) {
  return db
    .prepare(
      `SELECT e.description, e.category_id, s.amount_cents,
         substr(COALESCE(e.settled_date, substr(e.occurred_at, 1, 10)), 1, 7) AS month,
         (SELECT se.raw_text FROM entry_staging_events l
            JOIN staging_events se ON se.id = l.staging_event_id
            WHERE l.entry_id = e.id ORDER BY se.id LIMIT 1) AS raw_text
       FROM journal_entries e JOIN splits s ON s.entry_id = e.id AND s.position = 0
       WHERE e.type <> 'TRANSFER' AND e.status IN ('POSTED', 'RECONCILED')
         AND e.category_id IS NOT NULL AND e.category_source IN ('RULE', 'MANUAL')
         AND EXISTS (SELECT 1 FROM entry_staging_events l
           JOIN staging_events se ON se.id = l.staging_event_id
           WHERE l.entry_id = e.id AND se.source IN ('FILE', 'PSD2'))
       ORDER BY e.id`,
    )
    .all() as Array<{
    description: string;
    category_id: string;
    amount_cents: number;
    month: string;
    raw_text: string | null;
  }>;
}

const pct = (part: number, total: number) =>
  total === 0 ? "—" : `${((part * 100) / total).toFixed(1).replace(".", ",")} %`;
const euros = (microEur: number) => `${(microEur / 1e6).toFixed(4).replace(".", ",")} €`;

function parseArgs(args: readonly string[]): { path: string; limit: number } | null {
  const rest = args.filter((a) => a !== "--");
  let limit = DEFAULT_LIMIT;
  const i = rest.indexOf("--limit");
  if (i >= 0) {
    const value = rest[i + 1];
    if (value === undefined || !/^[1-9]\d*$/.test(value)) return null;
    limit = Number(value);
    rest.splice(i, 2);
  }
  const [path] = rest;
  if (path === undefined || rest.length !== 1 || path.startsWith("-")) return null;
  return { path, limit };
}

export async function main(args: readonly string[], io: EvalIo): Promise<number> {
  const parsed = parseArgs(args);
  if (parsed === null) {
    io.err(USAGE);
    return 2;
  }
  if (!existsSync(parsed.path)) {
    io.err(`No encuentro la base: ${parsed.path}`);
    return 2;
  }
  if (existsSync(`${parsed.path}-wal`)) {
    io.err(
      "Aviso: hay un fichero -wal junto a la copia; lo que haya en él no se lee. Mejor una copia hecha con la base cerrada.",
    );
  }
  const provider = io.provider === undefined ? createProvider(io.env) : io.provider;
  if (provider === null) {
    io.err("No hay IA configurada: falta ANTHROPIC_API_KEY (o AI_PROVIDER=none).");
    return 1;
  }

  const db = openReadOnly(parsed.path);
  let categories: Category[];
  let rows: ReturnType<typeof readMovements>;
  let book: BookContext;
  try {
    categories = readCategories(db);
    rows = readMovements(db);
    book = bookContext(db);
  } finally {
    db.close();
  }
  const parentOf = new Map(categories.map((c) => [c.id, c.parentId]));
  // A la IA, lo mismo que le manda el servidor: id, nombre, grupo, tipo y qué entra (014).
  const options = withDescriptions(categories.map(({ parentId: _, ...c }) => c));

  // Igual que el servidor: personas y conceptos vacíos no van a la IA (irían a revisión).
  let notSent = 0;
  // Con la categoría buena archivada la IA no puede acertar: no se cuenta como fallo suyo.
  let archived = 0;
  const groups = new Map<
    string,
    { movement: AiMovement; movements: Movement[]; rawText: string }
  >();
  for (const row of rows) {
    if (!parentOf.has(row.category_id)) {
      archived++;
      continue;
    }
    const movement = toAiMovement({ description: row.description, amountCents: row.amount_cents });
    if (isPersonMovement(row.description) || isPersonMovement(row.raw_text ?? "") || !movement) {
      notSent++;
      continue;
    }
    const key = `${movement.direction}|${movement.description}`;
    const group = groups.get(key) ?? {
      movement,
      movements: [],
      rawText: sanitizeForAi(row.raw_text ?? ""),
    };
    group.movements.push({ categoryId: row.category_id, month: row.month });
    groups.set(key, group);
  }
  // Los comercios con más movimientos primero; si hay más que el límite, se mide una muestra.
  const all = [...groups.values()].sort((a, b) => b.movements.length - a.movements.length);
  const sample = all.slice(0, parsed.limit);
  const sampleNotSent = all.length === sample.length ? notSent : 0;

  let calls = 0;
  let costMicroEur = 0;
  let auto = 0;
  let autoExact = 0;
  let autoRight = 0;
  let review = 0;
  let invalid = 0;
  io.out(`Proveedor: ${provider.id}. Comercios a medir: ${sample.length} de ${all.length}.`);
  for (const group of sample) {
    let result: Awaited<ReturnType<AiProvider["classify"]>>;
    try {
      calls++;
      // Como el servidor, con contexto; pero sin el propio comercio entre los ejemplos, que
      // sería darle la respuesta.
      const examples = (book.examples(group.movement.direction) ?? []).filter(
        (e) => e.merchant !== group.movement.description,
      );
      result = await provider.classify(
        {
          movement: group.movement,
          categories: options,
          allowSearch: provider.canSearch,
          context: {
            ...(group.rawText !== "" && group.rawText !== group.movement.description
              ? { rawText: group.rawText }
              : {}),
            occurrences: group.movements.length,
            examples,
          },
        },
        AbortSignal.timeout(CLAUDE_TIMEOUT_MS),
      );
    } catch (error) {
      if (error instanceof AiUnavailableError) {
        io.err(`La IA no respondió (${error.code}) tras ${calls - 1} llamadas: medida cortada.`);
        return 1;
      }
      invalid += group.movements.length;
      continue;
    }
    costMicroEur += estimateCostMicroEur(result.model, result.usage);
    const decision = resolveAiAnswer(result.answer, options, group.movement.direction);
    if (decision.kind === "INVALID") {
      invalid += group.movements.length;
      continue;
    }
    if (decision.kind === "REVIEW") {
      review += group.movements.length;
      continue;
    }
    for (const m of group.movements) {
      auto++;
      if (decision.categoryId === m.categoryId) autoExact++;
      // Elegir el grupo de la categoría buena es acertar, con menos detalle (H1).
      if (
        decision.categoryId === m.categoryId ||
        decision.categoryId === parentOf.get(m.categoryId)
      )
        autoRight++;
    }
  }

  const measured = sample.flatMap((g) => g.movements);
  const total = measured.length + sampleNotSent;
  const toReview = review + invalid + sampleNotSent;
  const months = new Set([...groups.values()].flatMap((g) => g.movements.map((m) => m.month)));
  // Al mes: lo que costaría mandar a la IA todos los comercios, repartido en los meses de la copia.
  const perCall = calls === 0 ? 0 : costMicroEur / calls;
  const perMonth = months.size === 0 ? 0 : Math.round((perCall * all.length) / months.size);

  io.out(`Movimientos medidos: ${total} (${calls} llamadas a la IA).`);
  io.out(
    `Se asentarían solos: ${auto} (${pct(auto, total)}). Precisión: ${pct(autoRight, auto)} (objetivo ≥ 90 %); exacta, sin contar el grupo: ${pct(autoExact, auto)}.`,
  );
  io.out(
    `A revisión: ${toReview} (${pct(toReview, total)}): dudosos ${review}, respuesta no válida ${invalid}, personas o sin concepto ${sampleNotSent}.`,
  );
  io.out(
    `Coste de esta medida: ${euros(costMicroEur)}. Estimado al mes: ${euros(perMonth)} (${all.length} comercios en ${months.size} meses).`,
  );
  if (sample.length < all.length) {
    io.out(
      `Ojo: es una muestra de ${sample.length} de ${all.length} comercios (los de más movimientos, que suelen ser los más fáciles): la precisión puede salir optimista y el coste al mes es una extrapolación.`,
    );
  }
  if (archived > 0) {
    io.out(
      `Fuera de la medida: ${archived} movimientos cuya categoría está archivada (la IA no puede elegirla).`,
    );
  }
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  void main(process.argv.slice(2), {
    out: (line) => console.log(line),
    err: (line) => console.error(line),
    now: () => new Date().toISOString(),
    env: process.env,
  }).then((code) => {
    process.exitCode = code;
  });
}
